// Relie le site à Supabase. Rien à modifier ici : les réglages sont dans config.js.
window.BACKEND = (() => {
  const c = window.CONFIG || {};
  if (!window.supabase || !/^https?:\/\//.test(c.url || '') || /COLLEZ_ICI/.test((c.cle || 'COLLEZ_ICI') + (c.email || 'COLLEZ_ICI'))) return null;
  const url = new URL(c.url).origin;
  const sb = window.supabase.createClient(url, c.cle);
  const fail = e => { throw { code: e.code == '42501' || e.status == 401 || e.status == 403 ? 'invalid_argument' : 'unavailable', message: e.message }; };
  const listeners = [];
  const wrap = r => ({ id: r.id, exists: true, data: () => r.data, metadata: { fromCache: false } });

  async function load(l) {
    const n = ++l.n;
    let q = sb.from('docs').select('id,data').eq('collection', l.col);
    if (l.id) q = q.eq('id', l.id);
    const { data, error } = await q;
    if (n != l.n) return;
    if (error) { if (!l.ok) l.error?.(error); return; }
    l.ok = true;
    const docs = data.map(wrap);
    l.next(l.id ? docs[0] || { id: l.id, exists: false, data: () => undefined, metadata: { fromCache: false } }
                : { docs, empty: !docs.length, metadata: { fromCache: false } });
  }
  const refresh = col => Promise.all(listeners.filter(l => !col || l.col == col).map(load));
  const listen = (col, id, next, error) => { const l = { col, id, next, error, n: 0 }; listeners.push(l); load(l); };

  sb.channel('docs').on('postgres_changes', { event: '*', schema: 'public', table: 'docs' },
    p => refresh((p.new && p.new.collection) || (p.old && p.old.collection))).subscribe();
  // Filet de sécurité si la connexion en direct est coupée.
  setInterval(() => { if (!document.hidden) refresh(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });

  const doc = (col, id = crypto.randomUUID()) => ({
    id,
    async set(data) {
      const { error } = await sb.from('docs').upsert({ collection: col, id, data, maj: new Date().toISOString() });
      if (error) fail(error);
      refresh(col);
    },
    async update(part) {
      const { data: row, error } = await sb.from('docs').select('data').eq('collection', col).eq('id', id).maybeSingle();
      if (error) fail(error);
      if (!row) fail({ message: 'introuvable' });
      await this.set({ ...row.data, ...part });
    },
    async delete() {
      const { data, error } = await sb.from('docs').delete().eq('collection', col).eq('id', id).select('id');
      if (error) fail(error);
      refresh(col);
      if (!data.length) fail({ code: '42501', message: 'refusé' });
    },
    onSnapshot: (next, error) => listen(col, id, next, error)
  });

  return {
    db: { doc: p => doc(...p.split('/')), collection: col => ({ doc: id => doc(col, id), onSnapshot: (n, e) => listen(col, null, n, e) }) },
    assets: {
      async upload(blob) {
        const id = crypto.randomUUID() + '.jpg';
        const { error } = await sb.storage.from('photos').upload(id, blob, { contentType: 'image/jpeg', cacheControl: '31536000' });
        if (error) throw error;
        return { id };
      },
      async delete(id) { const { error } = await sb.storage.from('photos').remove([id]); if (error) throw error; }
    },
    photo: id => url + '/storage/v1/object/public/photos/' + encodeURIComponent(id),
    refresh,
    async connected() { return !!(await sb.auth.getSession()).data.session; },
    async login(password) {
      const { error } = await sb.auth.signInWithPassword({ email: c.email, password });
      if (!error) return '';
      return error.code == 'invalid_credentials' ? 'Mot de passe incorrect.' : error.status == 429 ? 'Trop d’essais. Attendez quelques minutes.' : 'Connexion impossible. Vérifiez votre connexion internet et réessayez.';
    },
    async change(old, password) {
      const t = await this.login(old);
      if (t) return t == 'Mot de passe incorrect.' ? 'Le mot de passe actuel est incorrect.' : t;
      const { error } = await sb.auth.updateUser({ password });
      if (error) return error.code == 'same_password' ? 'Choisissez un mot de passe différent de l’actuel.' : error.code == 'weak_password' ? 'Ce mot de passe est trop simple.' : 'Le mot de passe n’a pas été changé. Réessayez.';
      await sb.auth.signOut({ scope: 'others' });
      return '';
    },
    logout: () => sb.auth.signOut({ scope: 'local' }),
    onLogout: f => { sb.auth.onAuthStateChange(e => { if (e == 'SIGNED_OUT') setTimeout(f); }); }
  };
})();
