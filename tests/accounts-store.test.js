import { describe, it, expect, beforeEach } from 'vitest';
import { createAccountsStore } from '../src/lib/accounts-store.js';

function memoryStorage() {
  const data = {};
  return {
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
    removeItem: (k) => { delete data[k]; },
  };
}

const session = (id, email, rt = 'r-' + id) => ({
  access_token: 'a-' + id,
  refresh_token: rt,
  user: { id, email, user_metadata: { full_name: 'User ' + id } },
});

describe('accounts store', () => {
  let store;
  beforeEach(() => { store = createAccountsStore(memoryStorage()); });

  it('starts empty', () => {
    expect(store.list()).toEqual([]);
  });

  it('saves a session as an account', () => {
    store.save(session('1', 'a@x.com'));
    expect(store.list()).toEqual([
      { id: '1', email: 'a@x.com', name: 'User 1', avatar: null, access_token: 'a-1', refresh_token: 'r-1' },
    ]);
  });

  it('updates tokens for an existing account instead of duplicating', () => {
    store.save(session('1', 'a@x.com'));
    store.save(session('1', 'a@x.com', 'r-new'));
    expect(store.list()).toHaveLength(1);
    expect(store.get('1').refresh_token).toBe('r-new');
  });

  it('keeps multiple accounts', () => {
    store.save(session('1', 'a@x.com'));
    store.save(session('2', 'b@x.com'));
    expect(store.list().map((a) => a.id)).toEqual(['1', '2']);
  });

  it('updates profile display info', () => {
    store.save(session('1', 'a@x.com'));
    store.updateProfile('1', { name: 'Ayesha', avatar: 'http://img' });
    expect(store.get('1')).toMatchObject({ name: 'Ayesha', avatar: 'http://img' });
  });

  it('removes an account', () => {
    store.save(session('1', 'a@x.com'));
    store.save(session('2', 'b@x.com'));
    store.remove('1');
    expect(store.list().map((a) => a.id)).toEqual(['2']);
  });

  it('survives corrupted storage', () => {
    const s = memoryStorage();
    s.setItem('starlings_accounts', '{not json');
    expect(createAccountsStore(s).list()).toEqual([]);
  });

  it('ignores sessions without a user', () => {
    store.save(null);
    store.save({ access_token: 'x' });
    expect(store.list()).toEqual([]);
  });
});
