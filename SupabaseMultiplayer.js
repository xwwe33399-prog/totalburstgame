import { GAME_ROOM, SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from './config.js';

const SDK_URL = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

export class SupabaseMultiplayer {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.client = null;
    this.channel = null;
    this.userId = null;
    this.username = 'Player';
    this.avatarUrl = null;
    this.stats = { kills: 0, deaths: 0 };
    this.connected = false;
    this.accessToken = null;
    this.pings = new Map();
    this.worldClockOffsetMs = 0;
    this.repairTimers = new Map();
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
      .select('kills,deaths,avatar_url').eq('user_id', this.userId).maybeSingle();
    if (statsError) throw statsError;
    this.stats = { kills: saved?.kills ?? 0, deaths: saved?.deaths ?? 0 };
    this.avatarUrl = saved?.avatar_url || null;
    await this.saveProfile();

    this.channel = this.client.channel(GAME_ROOM, {
      config: { private: true, broadcast: { self: false }, presence: { key: this.userId } },
    });
    this.channel
      .on('presence', { event: 'sync' }, () => this.updatePresence())
      .on('broadcast', { event: 'player-state' }, ({ payload }) => this.callbacks.onPlayerState?.(payload))
      .on('broadcast', { event: 'player-action' }, ({ payload }) => this.callbacks.onPlayerAction?.(payload))
      .on('broadcast', { event: 'player-ping' }, ({ payload }) => {
        if (!payload?.user_id || payload.user_id === this.userId || !Number.isFinite(payload.ping)) return;
        this.pings.set(payload.user_id, { ping: payload.ping, at: Date.now() });
        this.callbacks.onPlayerPing?.(payload.user_id, payload.ping);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'player_stats' }, () => { void this.refreshLeaderboard(); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'player_builds' }, (change) => {
        this.callbacks.onBuildChange?.(change);
        if (change.new?.repair_complete_at) this.scheduleBuildRepairFinish(change.new);
        else if (change.old?.id) this.clearBuildRepairTimer(change.old.id);
      })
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
          const trackError = await this.channel.track({ user_id: this.userId, username: this.username, avatar_url: this.avatarUrl });
          if (trackError && trackError !== 'ok') console.warn('Presence could not be tracked:', trackError);
          this.updatePresence();
          await this.refreshLeaderboard();
          await this.syncWorldClock().catch((clockError) => console.warn('Shared game clock is unavailable:', clockError));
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
        players.push({ id, username: cleanUsername(entry?.username || 'Player'), avatar_url: entry?.avatar_url || null });
      }
    }
    this.callbacks.onPresence?.(players);
  }

  async refreshLeaderboard() {
    if (!this.client) return;
    const { data, error } = await this.client.from('player_stats')
      .select('user_id,username,kills,deaths').order('kills', { ascending: false })
      .order('deaths', { ascending: true }).limit(8);
    if (error) return;
    const entries = [...(data || [])];
    if (this.userId && !entries.some((entry) => entry.user_id === this.userId)) {
      const { data: own } = await this.client.from('player_stats').select('user_id,username,kills,deaths').eq('user_id', this.userId).maybeSingle();
      if (own) entries.push(own);
    }
    this.callbacks.onLeaderboard?.(entries);
  }

  async syncWorldClock() {
    if (!this.client) return 0;
    const before = Date.now();
    const { data, error } = await this.client.rpc('get_game_world_time');
    const after = Date.now();
    if (error) throw error;
    const serverTime = new Date(data).getTime();
    if (!Number.isFinite(serverTime)) throw new Error('Supabase returned an invalid game clock.');
    this.worldClockOffsetMs = serverTime - (before + after) / 2;
    this.callbacks.onWorldClock?.(this.worldClockOffsetMs);
    return this.worldClockOffsetMs;
  }

  async loadBuilds() {
    if (!this.client) return [];
    const rows = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await this.client.from('player_builds')
        .select('id,kind,x,y,z,yaw,health,parent_id,repair_amount,repair_complete_at,created_at')
        .order('created_at', { ascending: true }).range(from, from + 999);
      if (error) throw error;
      rows.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
    this.callbacks.onBuilds?.(rows);
    for (const row of rows) if (row.repair_complete_at) this.scheduleBuildRepairFinish(row);
    return rows;
  }

  clearBuildRepairTimer(id) {
    const timer = this.repairTimers.get(id);
    if (timer) window.clearTimeout(timer);
    this.repairTimers.delete(id);
  }

  scheduleBuildRepairFinish(row) {
    if (!row?.id || !row.repair_complete_at || !this.connected) return;
    this.clearBuildRepairTimer(row.id);
    const serverTime = new Date(row.repair_complete_at).getTime();
    const wait = Math.max(0, serverTime - Date.now() - this.worldClockOffsetMs);
    this.repairTimers.set(row.id, window.setTimeout(() => {
      this.repairTimers.delete(row.id);
      void this.finishBuildRepair(row.id).catch(() => {});
    }, wait + 30));
  }

  async loadBuildQuota() {
    if (!this.client) return null;
    const { data, error } = await this.client.rpc('get_player_build_quota');
    if (error) throw error;
    this.callbacks.onBuildQuota?.(data);
    return data;
  }

  async createBuild(build) {
    if (!this.connected) throw new Error('Connect to the lobby before building.');
    const { data, error } = await this.client.rpc('place_player_build', {
      p_kind: build.kind, p_x: build.x, p_y: build.y, p_z: build.z, p_yaw: build.yaw, p_parent_id: build.parent_id,
    });
    if (error) throw error;
    return data;
  }

  async moveBuild(id, build) {
    if (!this.connected) throw new Error('Connect to the lobby before editing a wall.');
    const { data, error } = await this.client.rpc('move_player_wall', {
      p_build_id: id, p_x: build.x, p_y: build.y, p_z: build.z, p_yaw: build.yaw, p_parent_id: build.parent_id || null,
    });
    if (error) throw error;
    return data;
  }

  async damageBuild(id, damage) {
    if (!this.connected) return;
    const { error } = await this.client.rpc('damage_player_build', { p_build_id: id, p_damage: Math.max(1, Math.round(damage)) });
    if (error) console.warn('Build damage could not be saved:', error);
  }

  async startBuildRepair(id) {
    if (!this.connected) throw new Error('Connect to the lobby before repairing.');
    const { data, error } = await this.client.rpc('start_player_build_repair', { p_build_id: id });
    if (error) throw error;
    this.scheduleBuildRepairFinish({ id, repair_complete_at: data });
    return data;
  }

  async finishBuildRepair(id) {
    if (!this.connected) return;
    const { error } = await this.client.rpc('finish_player_build_repair', { p_build_id: id });
    if (error) console.warn('Build repair could not finish:', error);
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
      if (!data || data.length < pageSize) break;
    }
    return all.reverse();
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

  async setAvatarUrl(url) {
    if (!this.client || !this.userId || !this.connected) throw new Error('Connect to the lobby before applying an avatar.');
    const { error } = await this.client.from('player_stats').update({ avatar_url: url || null }).eq('user_id', this.userId);
    if (error) throw error;
    this.avatarUrl = url || null;
    if (this.channel) {
      await this.channel.track({ user_id: this.userId, username: this.username, avatar_url: this.avatarUrl });
      this.updatePresence();
    }
    return this.avatarUrl;
  }

  async uploadAvatarBlob(blob, width, height) {
    if (!this.client || !this.userId || !this.connected) throw new Error('Connect to the lobby before uploading an avatar.');
    if (!(blob instanceof Blob) || blob.type !== 'image/webp' || blob.size > 300000) throw new Error('Avatar must be a WebP image smaller than 300 KB.');
    const path = `${this.userId}/${crypto.randomUUID()}.webp`;
    const bucket = this.client.storage.from('player-avatars');
    const { error: uploadError } = await bucket.upload(path, blob, { contentType: 'image/webp', cacheControl: '31536000', upsert: false });
    if (uploadError) throw uploadError;
    const publicUrl = bucket.getPublicUrl(path).data.publicUrl;
    const { data, error } = await this.client.from('player_avatars').insert({ user_id: this.userId, object_path: path, width, height, size_bytes: blob.size })
      .select('id,user_id,object_path,width,height,size_bytes,created_at').single();
    if (error) { await bucket.remove([path]).catch(() => {}); throw error; }
    const avatar = { ...data, avatar_url: publicUrl };
    await this.setAvatarUrl(publicUrl);
    return avatar;
  }

  async loadAvatarGallery(page = 0) {
    if (!this.client) throw new Error('Connect to the lobby to browse avatars.');
    const pageSize = 10;
    const currentPage = Math.max(0, page);
    const from = currentPage * pageSize;
    const { data, error } = await this.client.from('player_avatars')
      .select('id,user_id,object_path,width,height,size_bytes,created_at')
      .order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, from + pageSize);
    if (error) throw error;
    const bucket = this.client.storage.from('player-avatars');
    const rows = data || [];
    return { items: rows.slice(0, pageSize).map((row) => ({ ...row, avatar_url: bucket.getPublicUrl(row.object_path).data.publicUrl })), hasNext: rows.length > pageSize, page: currentPage };
  }

  async setUsername(username) {
    this.username = cleanUsername(username);
    if (!this.client || !this.userId) return this.username;
    await this.claimUsername(this.username);
    if (this.connected && this.channel) {
      await this.channel.track({ user_id: this.userId, username: this.username, avatar_url: this.avatarUrl });
      await this.saveProfile();
      this.updatePresence();
      await this.refreshLeaderboard();
    }
    return this.username;
  }

  sendState(state) {
    if (this.connected) void this.channel.send({ type: 'broadcast', event: 'player-state', payload: { ...state, avatar_url: this.avatarUrl, user_id: this.userId, username: this.username } }).catch(() => {});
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
    this.pings.set(this.userId, { ping, at: Date.now() });
    this.callbacks.onPlayerPing?.(this.userId, ping);
    void this.channel.send({ type: 'broadcast', event: 'player-ping', payload: { user_id: this.userId, ping } });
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
    for (const timer of this.repairTimers.values()) window.clearTimeout(timer);
    this.repairTimers.clear();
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

