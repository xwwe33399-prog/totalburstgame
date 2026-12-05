import { GAME_ROOM, SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from './config.js';

const SDK_URL = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

export class SupabaseMultiplayer {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.client = null;
    this.channel = null;
    this.userId = null;
    this.username = 'Player';
    this.stats = { kills: 0, deaths: 0 };
    this.connected = false;
    this.accessToken = null;
  }

  async connect(username) {
    this.username = cleanUsername(username);
    const { createClient } = await import(SDK_URL);
    this.client = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: false },
    });
    this.client.auth.onAuthStateChange((_event, session) => { if (session?.access_token) this.accessToken = session.access_token; });
    let { data: { session } } = await this.client.auth.getSession();
    if (!session) {
      const { data, error } = await this.client.auth.signInAnonymously({ options: { data: { username: this.username } } });
      if (error) throw error;
      session = data.session;
    }
    this.userId = session.user.id;
    this.accessToken = session.access_token;
    await this.claimUsername(this.username);

    const { data: saved, error: statsError } = await this.client.from('player_stats')
      .select('kills,deaths').eq('user_id', this.userId).maybeSingle();
    if (statsError) throw statsError;
    this.stats = { kills: saved?.kills ?? 0, deaths: saved?.deaths ?? 0 };
    await this.saveProfile();

    this.channel = this.client.channel(GAME_ROOM, {
      config: { private: true, broadcast: { self: false }, presence: { key: this.userId } },
    });
    this.channel
      .on('presence', { event: 'sync' }, () => this.updatePresence())
      .on('broadcast', { event: 'player-state' }, ({ payload }) => this.callbacks.onPlayerState?.(payload))
      .on('broadcast', { event: 'player-action' }, ({ payload }) => this.callbacks.onPlayerAction?.(payload))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'player_stats' }, () => { void this.refreshLeaderboard(); })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'game_chat' }, ({ new: row }) => {
        this.callbacks.onChatMessage?.({
          id: row.id,
          user_id: row.user_id,
          username: row.username,
          text: row.message,
          created_at: row.created_at,
        });
      });

    await new Promise((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error('Realtime lobby timed out.')), 12000);
      this.channel.subscribe(async (status, error) => {
        if (status === 'SUBSCRIBED' && !this.connected) {
          this.connected = true;
          window.clearTimeout(timeout);
          const trackError = await this.channel.track({ user_id: this.userId, username: this.username });
          if (trackError && trackError !== 'ok') console.warn('Presence could not be tracked:', trackError);
          this.updatePresence();
          await this.refreshLeaderboard();
          await this.loadChatHistory();
          resolve();
        } else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) {
          window.clearTimeout(timeout);
          reject(error || new Error(`Realtime channel status: ${status}`));
        }
      });
    });
    return true;
  }

  async claimUsername(username) {
    const { data, error } = await this.client.rpc('claim_player_username', { requested_username: cleanUsername(username) });
    if (error) throw error;
    this.username = cleanUsername(data);
    return this.username;
  }

  updatePresence() {
    const state = this.channel?.presenceState() ?? {};
    const players = [];
    for (const [key, entries] of Object.entries(state)) {
      const entry = entries?.[0];
      const id = entry?.user_id || key;
      if (id && !players.some((player) => player.id === id)) {
        players.push({ id, username: cleanUsername(entry?.username || 'Player') });
      }
    }
    this.callbacks.onPresence?.(players);
  }

  async refreshLeaderboard() {
    if (!this.client) return;
    const { data, error } = await this.client.from('player_stats')
      .select('user_id,username,kills,deaths').order('kills', { ascending: false })
      .order('deaths', { ascending: true }).limit(8);
    if (!error) this.callbacks.onLeaderboard?.(data || []);
  }

  async loadChatHistory() {
    if (!this.client) return;
    const { data, error } = await this.client.from('game_chat')
      .select('id,user_id,username,message,created_at')
      .order('created_at', { ascending: false })
      .limit(40);
    if (!error) this.callbacks.onChatHistory?.((data || []).reverse().map((row) => ({
      id: row.id,
      user_id: row.user_id,
      username: row.username,
      text: row.message,
      created_at: row.created_at,
    })));
  }

  async loadBulletHoles() {
    if (!this.client) return [];
    const all = [];
    const pageSize = 1000;
    for (let from = 0; ; from += pageSize) {
      const { data, error } = await this.client.from('map_bullet_holes')
        .select('id,username,weapon,x,y,z,nx,ny,nz,created_at')
        .order('created_at', { ascending: false })
        .range(from, from + pageSize - 1);
      if (error) throw error;
      all.push(...(data || []));
      if (!data || data.length < pageSize || all.length >= 12000) break;
    }
    return all.reverse().slice(-12000);
  }

  async saveBulletHoles(holes, weapon) {
    if (!this.client || !this.userId || !this.connected || !holes?.length) return;
    const rows = holes.filter((hole) => [hole.x, hole.y, hole.z, hole.nx, hole.ny, hole.nz].every(Number.isFinite))
      .map((hole) => ({
        user_id: this.userId,
        username: this.username,
        weapon,
        x: hole.x, y: hole.y, z: hole.z,
        nx: hole.nx, ny: hole.ny, nz: hole.nz,
      }));
    if (!rows.length) return;
    const { error } = await this.client.from('map_bullet_holes').insert(rows);
    if (error) throw error;
  }

  async saveProfile() {
    if (!this.client || !this.userId) return;
    const { error } = await this.client.from('player_stats').upsert({
      user_id: this.userId,
      username: this.username,
      kills: this.stats.kills,
      deaths: this.stats.deaths,
    }, { onConflict: 'user_id' });
    if (error) throw error;
  }

  async setUsername(username) {
    this.username = cleanUsername(username);
    if (!this.client || !this.userId) return this.username;
    await this.claimUsername(this.username);
    if (this.connected && this.channel) {
      await this.channel.track({ user_id: this.userId, username: this.username });
      await this.saveProfile();
      this.updatePresence();
      await this.refreshLeaderboard();
    }
    return this.username;
  }

  sendState(state) {
    if (this.connected) void this.channel.send({ type: 'broadcast', event: 'player-state', payload: { ...state, user_id: this.userId, username: this.username } }).catch(() => {});
  }

  sendAction(action) {
    if (this.connected) void this.channel.send({ type: 'broadcast', event: 'player-action', payload: { ...action, user_id: this.userId, username: this.username } }).catch(() => {});
  }

  async sendChat(text) {
    if (!this.connected) return false;
    const message = String(text).trim().slice(0, 120);
    if (!message) return false;
    const { data, error } = await this.client.from('game_chat').insert({
      user_id: this.userId,
      username: this.username,
      message,
    }).select('id,user_id,username,message,created_at').single();
    if (error) throw error;
    return data;
  }

  async updatePing() {
    if (!this.connected || !this.channel) return null;
    const start = performance.now();
    const result = await this.channel.send({ type: 'broadcast', event: 'ping', payload: { user_id: this.userId, sent_at: start } });
    if (result !== 'ok') return null;
    const ping = Math.round(performance.now() - start);
    this.callbacks.onPing?.(ping);
    return ping;
  }

  async addStat(stat) {
    if (!['kills', 'deaths'].includes(stat)) return;
    this.stats[stat] += 1;
    await this.saveProfile();
    await this.refreshLeaderboard();
  }

  deleteOwnStatsOnExit() {
    if (!this.userId || !this.accessToken) return Promise.resolve();
    const url = new URL('/rest/v1/player_stats', SUPABASE_URL);
    url.searchParams.set('user_id', `eq.${this.userId}`);
    return fetch(url, {
      method: 'DELETE',
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${this.accessToken}`,
        Prefer: 'return=minimal',
      },
      keepalive: true,
    }).then((response) => {
      if (!response.ok) console.warn('Could not remove the player row on exit:', response.status);
    }).catch((error) => console.warn('Could not remove the player row on exit:', error));
  }

  async disconnect() {
    const channel = this.channel;
    this.channel = null;
    this.connected = false;
    const untrack = channel ? channel.untrack().catch(() => {}) : Promise.resolve();
    const removeStats = this.deleteOwnStatsOnExit();
    await Promise.all([untrack, removeStats]);
    if (channel) {
      try { await this.client?.removeChannel(channel); } catch (error) { console.warn('Lobby cleanup failed:', error); }
    }
  }
}

export function cleanUsername(value) {
  const cleaned = String(value || '').replace(/[^a-zA-Z0-9 _-]/g, '').trim().slice(0, 16);
  return cleaned || 'Player';
}

