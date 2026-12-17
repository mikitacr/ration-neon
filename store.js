"use strict";

function createNutritionStore({ storage, client, onChange, onStatus }) {
  const prefix = "ration.neon.data.v1.";
  const table = "ration_records";
  const profile = { user: null, ready: !client, status: "Локальный режим" };
  let running = false;
  let queued = false;
  let timer;
  let claimedFor;

  const currentUser = () => profile.user?.id || null;
  const cacheKey = user => prefix + (user || "guest");

  function read(user = currentUser()) {
    try {
      return JSON.parse(storage.getItem(cacheKey(user))) || { records: {}, pending: {} };
    } catch {
      return { records: {}, pending: {} };
    }
  }

  function status(message) {
    if (profile.status === message) return;
    profile.status = message;
    onStatus();
  }

  function put(changes, onlyNew = false) {
    const user = currentUser();
    const cache = read(user);
    for (const { id, payload } of changes) {
      if (onlyNew && Object.hasOwn(cache.records, id)) continue;
      cache.records[id] = payload;
      if (user) cache.pending[id] = newId();
    }
    storage.setItem(cacheKey(user), JSON.stringify(cache));
    if (user) {
      status("Сохраняем изменения…");
      schedule(250);
    }
    onChange();
  }

  function newId() {
    return globalThis.crypto.randomUUID?.() || Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
  }

  function schedule(delay = 0) {
    clearTimeout(timer);
    timer = setTimeout(sync, delay);
  }

  async function exchange(user) {
    if (claimedFor !== user) {
      const { error } = await client.rpc("claim_ration_copy");
      if (error) throw error;
      if (currentUser() !== user) return;
      claimedFor = user;
    }
    const sent = read(user);
    const pending = Object.entries(sent.pending);
    for (let index = 0; index < pending.length; index += 100) {
      if (currentUser() !== user) return;
      const batch = pending.slice(index, index + 100);
      const rows = batch.map(([record_id]) => ({ user_id: user, record_id, payload: sent.records[record_id] }));
      const { error } = await client.from(table).upsert(rows, { onConflict: "user_id,record_id" });
      if (error) throw error;
      const latest = read(user);
      for (const [id, version] of batch) {
        if (latest.pending[id] === version) delete latest.pending[id];
      }
      storage.setItem(cacheKey(user), JSON.stringify(latest));
    }

    const remote = {};
    let cursor = "";
    while (currentUser() === user) {
      const { data, error } = await client.from(table).select("record_id,payload")
        .eq("user_id", user).gt("record_id", cursor).order("record_id").limit(500);
      if (error) throw error;
      for (const row of data) remote[row.record_id] = row.payload;
      if (data.length < 500) break;
      cursor = data.at(-1).record_id;
    }
    if (currentUser() !== user) return;
    const latest = read(user);
    for (const id of Object.keys(latest.pending)) remote[id] = latest.records[id];
    if (JSON.stringify(remote) !== JSON.stringify(latest.records)) {
      storage.setItem(cacheKey(user), JSON.stringify({ records: remote, pending: latest.pending }));
      onChange();
    }
    status(Object.keys(latest.pending).length ? "Сохраняем изменения…" : "Синхронизировано");
  }

  async function sync() {
    const user = currentUser();
    if (!user) return;
    if (running) {
      queued = true;
      return;
    }
    running = true;
    try {
      await exchange(user);
    } catch {
      if (currentUser() === user) status("Нет синхронизации · данные в браузере");
    } finally {
      running = false;
      if (queued) {
        queued = false;
        schedule();
      }
    }
  }

  function guestRecords() {
    return Object.entries(read(null).records).filter(([, payload]) => payload !== null);
  }

  function importGuest() {
    if (currentUser()) put(guestRecords().map(([id, payload]) => ({ id, payload })), true);
  }

  function init() {
    window.addEventListener("storage", event => {
      if (event.key === cacheKey(currentUser())) onChange();
    });
    if (!client) return;
    client.onSessionChange(user => {
      setTimeout(() => {
        const previous = currentUser();
        const wasReady = profile.ready;
        profile.user = user;
        profile.ready = true;
        if (!wasReady || previous !== currentUser()) {
          claimedFor = undefined;
          status(profile.user ? "Подключаем аккаунт…" : "Локальный режим");
          onChange(true);
          if (profile.user) schedule();
        }
      }, 0);
    });
    window.addEventListener("online", sync);
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) void sync(); });
    setInterval(() => { if (!document.hidden) void sync(); }, 15000);
  }

  return { profile, init, sync, put, records: () => read().records, guestRecords, importGuest, newId };
}
