const source = window.supabase.createClient(
  "https://okdyzwhjvsqxnuxvdhzp.supabase.co",
  "sb_publishable_EvCU9kHZ4Ar9gxbvzXx6Jg_9lePz2Br",
  { auth: {
    storageKey: "ration.auth.v1", autoRefreshToken: false, detectSessionInUrl: false,
    storage: { getItem: key => localStorage.getItem(key), setItem() {}, removeItem() {} }
  } }
);
const button = document.querySelector("#read");
const status = document.querySelector("#status");
const download = document.querySelector("#download");
const preview = document.querySelector("#preview");

button.addEventListener("click", async () => {
  button.disabled = true;
  download.hidden = true;
  preview.hidden = true;
  try {
    const session = await source.auth.getUser();
    if (session.error || !session.data.user?.email_confirmed_at) {
      throw new Error("Войдите в исходный «Рацион» и подтвердите почту.");
    }
    const { id, email } = session.data.user;
    const records = Object.create(null);
    let cursor = "";
    for (;;) {
      const { data, error } = await source.from("ration_records").select("record_id,payload")
        .eq("user_id", id).gt("record_id", cursor).order("record_id").limit(500);
      if (error) throw error;
      for (const row of data) records[row.record_id] = row.payload;
      if (data.length < 500) break;
      cursor = data.at(-1).record_id;
    }
    const cache = JSON.parse(localStorage.getItem(`ration.data.v1.${id}`) || "null");
    for (const key of Object.keys(cache?.pending || {})) {
      if (Object.hasOwn(cache.records, key)) records[key] = cache.records[key];
    }
    const local = JSON.parse(localStorage.getItem("ration.data.v1.guest") || "null");
    const guestRecords = local?.records || {};
    const digits = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email.trim().toLowerCase()));
    const ownerHash = [...new Uint8Array(digits)].map(byte => byte.toString(16).padStart(2, "0")).join("");
    const snapshot = JSON.stringify({ ownerHash, records, guestRecords });
    document.querySelector("#snapshot").value = snapshot;
    if (download.hasAttribute("href")) URL.revokeObjectURL(download.href);
    download.href = URL.createObjectURL(new Blob([snapshot], { type: "application/json" }));
    download.hidden = false;
    preview.hidden = false;
    status.textContent = `Объектов в копии: ${Object.keys(records).length}`;
  } catch (error) {
    status.textContent = error.message || "Не удалось прочитать дневник.";
  } finally {
    button.disabled = false;
  }
});
