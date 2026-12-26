/* Saved accounts for "switch account" (Gmail-style).
   Each entry keeps the latest tokens for that user so we can
   restore their session with supabase.auth.setSession(). */

const KEY = 'starlings_accounts';

export function createAccountsStore(storage) {
  function read() {
    try {
      const parsed = JSON.parse(storage.getItem(KEY) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function write(list) {
    storage.setItem(KEY, JSON.stringify(list));
  }

  return {
    list: read,

    get(id) {
      return read().find((a) => a.id === id) || null;
    },

    save(session) {
      if (!session || !session.user || !session.refresh_token) return;
      const { user } = session;
      const list = read();
      const existing = list.find((a) => a.id === user.id);
      const entry = {
        id: user.id,
        email: user.email,
        name: existing?.name || user.user_metadata?.full_name || '',
        avatar: existing?.avatar ?? null,
        access_token: session.access_token,
        refresh_token: session.refresh_token,
      };
      if (existing) Object.assign(existing, entry);
      else list.push(entry);
      write(list);
    },

    updateProfile(id, { name, avatar }) {
      const list = read();
      const acc = list.find((a) => a.id === id);
      if (!acc) return;
      if (name !== undefined) acc.name = name;
      if (avatar !== undefined) acc.avatar = avatar;
      write(list);
    },

    remove(id) {
      write(read().filter((a) => a.id !== id));
    },
  };
}
