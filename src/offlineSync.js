import { supabase } from './supabaseClient';

// =====================================================================
// OFFLINE SYNC QUEUE
// When the device has no internet connection, new customers and
// transactions are saved into a LocalStorage queue instead of being
// sent straight to Supabase. As soon as the browser detects the
// connection is back, everything in the queue is sent in order.
//
// Deleting a customer and updating a credit limit are NOT queued for
// offline sync — they require an online connection at the moment they
// happen. This keeps the cascading-delete and credit-limit-edit logic
// simple and avoids subtle conflicts (e.g. deleting a customer who
// also has offline transactions still waiting in the queue).
// =====================================================================

const QUEUE_KEY = 'shop_credit_manager_offline_queue_v1';
const LOCAL_CUSTOMERS_CACHE_KEY = 'shop_credit_manager_local_customers_v1';
// Read-cache of the last known good data straight from Supabase, so the
// app has something real to show while fully offline (not just items
// still waiting in the write queue). Written every time a load from
// Supabase succeeds (or, in App.jsx, whenever the in-memory data
// changes), and read only as a fallback when the network is
// unavailable/unreachable.
const SERVER_SNAPSHOT_KEY = 'shop_credit_manager_server_snapshot_v1';
// Persistent map of offline-created local IDs -> real Supabase IDs,
// kept in localStorage (not just in-memory) so that ID resolution for
// queued transactions still works correctly across app restarts and
// across multiple separate sync passes (see syncQueue()).
const ID_MAP_KEY = 'shop_credit_manager_synced_id_map_v1';

// ---------------------------------------------------------------------
// Low level queue storage helpers
// ---------------------------------------------------------------------
function readQueue() {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed;
  } catch (err) {
    console.error('خطا در خواندن صف آفلاین:', err);
    return [];
  }
}

function writeQueue(queue) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
  } catch (err) {
    console.error('خطا در ذخیره صف آفلاین:', err);
  }
}

function generateLocalId() {
  return 'local_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10);
}

// ---------------------------------------------------------------------
// Local "optimistic" cache of customers, used so the UI can keep
// working (showing newly added offline customers) before they have
// ever reached Supabase.
// ---------------------------------------------------------------------
export function getLocalCustomersCache() {
  try {
    const raw = localStorage.getItem(LOCAL_CUSTOMERS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed;
  } catch (err) {
    console.error('خطا در خواندن کش مشتریان محلی:', err);
    return [];
  }
}

function saveToLocalCustomersCache(customer) {
  const cache = getLocalCustomersCache();
  cache.push(customer);
  try {
    localStorage.setItem(LOCAL_CUSTOMERS_CACHE_KEY, JSON.stringify(cache));
  } catch (err) {
    console.error('خطا در ذخیره کش مشتریان محلی:', err);
  }
}

export function removeFromLocalCustomersCache(localId) {
  const cache = getLocalCustomersCache().filter((c) => c.id !== localId);
  try {
    localStorage.setItem(LOCAL_CUSTOMERS_CACHE_KEY, JSON.stringify(cache));
  } catch (err) {
    console.error('خطا در حذف از کش مشتریان محلی:', err);
  }
}

// ---------------------------------------------------------------------
// Persistent local-id -> real-id map.
// Whenever an offline-created customer successfully syncs to Supabase,
// we remember the mapping here (not just in an in-memory Map for the
// current sync pass). This is what lets a transaction that references
// a "local_..." customer id resolve correctly even if:
//  - the customer synced in an *earlier* sync pass (e.g. a previous
//    app session, before a restart), or
//  - the app was closed/reloaded between the customer syncing and the
//    transaction syncing.
// Entries are pruned once no queued item still needs them.
// ---------------------------------------------------------------------
function readIdMap() {
  try {
    const raw = localStorage.getItem(ID_MAP_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (err) {
    console.error('خطا در خواندن نگاشت شناسه‌های همگام‌سازی:', err);
    return {};
  }
}

function writeIdMap(map) {
  try {
    localStorage.setItem(ID_MAP_KEY, JSON.stringify(map));
  } catch (err) {
    console.error('خطا در ذخیره نگاشت شناسه‌های همگام‌سازی:', err);
  }
}

function rememberSyncedId(localId, realId) {
  const map = readIdMap();
  map[localId] = realId;
  writeIdMap(map);
}

function resolveSyncedId(localId) {
  const map = readIdMap();
  return map[localId] || null;
}

// Drops id-map entries that no longer have any queued item referencing
// them, so the map doesn't grow forever across the lifetime of the app.
function pruneIdMap(remainingQueue) {
  const stillNeeded = new Set(
    remainingQueue
      .filter((item) => item.kind === 'create_transaction')
      .map((item) => item.payload.customer_id)
      .filter((id) => typeof id === 'string' && id.startsWith('local_'))
  );
  const map = readIdMap();
  let changed = false;
  for (const key of Object.keys(map)) {
    if (!stillNeeded.has(key)) {
      delete map[key];
      changed = true;
    }
  }
  if (changed) writeIdMap(map);
}

// ---------------------------------------------------------------------
// Public: is the device currently online?
// ---------------------------------------------------------------------
export function isOnline() {
  return typeof navigator !== 'undefined' ? navigator.onLine : true;
}

// ---------------------------------------------------------------------
// Public: queue a new customer for creation.
// Returns the locally-generated customer object so the UI can show it
// immediately (optimistic UI).
// ---------------------------------------------------------------------
export function queueCreateCustomer(customerData) {
  const localId = generateLocalId();
  const localCustomer = {
    id: localId,
    full_name: customerData.full_name,
    phone: customerData.phone,
    credit_limit: customerData.credit_limit || 0,
    created_at: new Date().toISOString(),
    _pendingSync: true,
  };

  const queue = readQueue();
  queue.push({
    queueId: generateLocalId(),
    kind: 'create_customer',
    localId,
    payload: {
      full_name: customerData.full_name,
      phone: customerData.phone,
      credit_limit: customerData.credit_limit || 0,
    },
    createdAt: Date.now(),
  });
  writeQueue(queue);
  saveToLocalCustomersCache(localCustomer);

  return localCustomer;
}

// ---------------------------------------------------------------------
// Public: queue a new transaction for creation.
// If the related customer was itself created offline (its id starts
// with "local_"), the queue item remembers that local id so that, at
// sync time, we substitute in the real Supabase-issued customer id.
// ---------------------------------------------------------------------
export function queueCreateTransaction(transactionData) {
  const localId = generateLocalId();
  const localTransaction = {
    id: localId,
    customer_id: transactionData.customer_id,
    amount: transactionData.amount,
    type: transactionData.type,
    description: transactionData.description,
    date: transactionData.date,
    is_correction: transactionData.is_correction || false,
    created_at: new Date().toISOString(),
    _pendingSync: true,
  };

  const queue = readQueue();
  queue.push({
    queueId: generateLocalId(),
    kind: 'create_transaction',
    localId,
    payload: {
      customer_id: transactionData.customer_id,
      amount: transactionData.amount,
      type: transactionData.type,
      description: transactionData.description,
      date: transactionData.date,
      is_correction: transactionData.is_correction || false,
    },
    createdAt: Date.now(),
  });
  writeQueue(queue);

  return localTransaction;
}

// ---------------------------------------------------------------------
// Public: pending (not-yet-synced) transactions, for display purposes.
// Derived directly from the write queue itself (not a separate cache),
// so there is exactly one source of truth and no risk of it drifting
// out of sync with what will actually be sent to Supabase. This is
// what lets pending transactions keep showing up in the UI after an
// app restart, instead of only reappearing once they finish syncing.
//
// If the transaction's customer was itself created offline and has
// since synced (its local id already resolved in the persistent id
// map), we display the transaction under the customer's real id so it
// still links up correctly with the now-synced customer row.
// ---------------------------------------------------------------------
export function getLocalTransactionsCache() {
  const queue = readQueue();
  const idMap = readIdMap();

  return queue
    .filter((item) => item.kind === 'create_transaction')
    .map((item) => {
      let customerId = item.payload.customer_id;
      if (typeof customerId === 'string' && customerId.startsWith('local_') && idMap[customerId]) {
        customerId = idMap[customerId];
      }
      return {
        id: item.localId,
        customer_id: customerId,
        amount: item.payload.amount,
        type: item.payload.type,
        description: item.payload.description,
        date: item.payload.date,
        is_correction: item.payload.is_correction,
        created_at: new Date(item.createdAt).toISOString(),
        _pendingSync: true,
      };
    });
}

// ---------------------------------------------------------------------
// Public: how many items are waiting to be synced?
// ---------------------------------------------------------------------
export function getPendingCount() {
  return readQueue().length;
}

// ---------------------------------------------------------------------
// Public: read-cache of the last known good server data (customers +
// transactions actually fetched from Supabase — never includes items
// that are only local/pending, to avoid ever double-counting them once
// they're merged back in by the caller). This is what lets the app
// show a customer's real history and balance while fully offline,
// instead of an empty list.
// ---------------------------------------------------------------------
export function saveServerSnapshot(customers, transactions) {
  try {
    localStorage.setItem(
      SERVER_SNAPSHOT_KEY,
      JSON.stringify({
        customers: Array.isArray(customers) ? customers : [],
        transactions: Array.isArray(transactions) ? transactions : [],
        savedAt: Date.now(),
      })
    );
  } catch (err) {
    console.error('خطا در ذخیره کش داده‌های سرور:', err);
  }
}

export function getServerSnapshot() {
  try {
    const raw = localStorage.getItem(SERVER_SNAPSHOT_KEY);
    if (!raw) return { customers: [], transactions: [], savedAt: null };
    const parsed = JSON.parse(raw);
    return {
      customers: Array.isArray(parsed.customers) ? parsed.customers : [],
      transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
      savedAt: parsed.savedAt || null,
    };
  } catch (err) {
    console.error('خطا در خواندن کش داده‌های سرور:', err);
    return { customers: [], transactions: [], savedAt: null };
  }
}

// ---------------------------------------------------------------------
// Public: process the entire queue against Supabase, in order.
// Returns { success: number, failed: number, idMap: Map<localId, realId> }
// idMap lets the caller refresh any in-memory references to the old
// local ids once the real Supabase ids exist.
//
// Each successfully-synced item is removed from the persisted queue
// IMMEDIATELY (not batched at the end), and every synced customer's
// local->real id mapping is written to persistent storage right away.
// This means an interrupted sync (tab closed, app killed, connection
// drop mid-pass) can never re-send an item that already succeeded, and
// a transaction waiting on a customer that synced in an *earlier* pass
// (e.g. before an app restart) still resolves correctly.
// ---------------------------------------------------------------------
export async function syncQueue() {
  const result = { success: 0, failed: 0, idMap: new Map() };

  if (!isOnline()) {
    return result;
  }

  const originalQueue = readQueue();
  if (originalQueue.length === 0) {
    return result;
  }

  let remainingQueue = originalQueue;

  for (const item of originalQueue) {
    try {
      if (item.kind === 'create_customer') {
        const { data, error } = await supabase
          .from('customers')
          .insert({
            full_name: item.payload.full_name,
            phone: item.payload.phone,
            credit_limit: item.payload.credit_limit,
          })
          .select()
          .single();

        if (error) throw error;

        result.idMap.set(item.localId, data.id);
        rememberSyncedId(item.localId, data.id);
        removeFromLocalCustomersCache(item.localId);
        result.success += 1;

        remainingQueue = remainingQueue.filter((q) => q.queueId !== item.queueId);
        writeQueue(remainingQueue);
      } else if (item.kind === 'create_transaction') {
        // If this transaction belongs to a customer that was also
        // created offline, swap in the now-real customer id — either
        // from this same pass, or from a previous one via the
        // persistent id map.
        let realCustomerId = item.payload.customer_id;
        if (typeof realCustomerId === 'string' && realCustomerId.startsWith('local_')) {
          const mapped = result.idMap.get(realCustomerId) || resolveSyncedId(realCustomerId);
          if (mapped) {
            realCustomerId = mapped;
          } else {
            // The matching customer hasn't synced yet, in this pass or
            // any previous one — leave this transaction queued and
            // retry later. This is a "waiting" state, not a failure.
            continue;
          }
        }

        const { error } = await supabase.from('transactions').insert({
          customer_id: realCustomerId,
          amount: item.payload.amount,
          type: item.payload.type,
          description: item.payload.description,
          date: item.payload.date,
          is_correction: item.payload.is_correction,
        });

        if (error) throw error;
        result.success += 1;

        remainingQueue = remainingQueue.filter((q) => q.queueId !== item.queueId);
        writeQueue(remainingQueue);
      }
    } catch (err) {
      console.error('خطا در همگام‌سازی آیتم صف:', err);
      result.failed += 1;
      // Left in remainingQueue as-is — retried on the next sync pass.
    }
  }

  pruneIdMap(remainingQueue);
  return result;
}

// ---------------------------------------------------------------------
// Public: register a callback that fires automatically whenever the
// browser regains connectivity, and attempts a sync immediately.
// Returns an unsubscribe function.
// ---------------------------------------------------------------------
export function registerAutoSync(onSyncComplete) {
  const handleOnline = async () => {
    const result = await syncQueue();
    if (onSyncComplete) {
      onSyncComplete(result);
    }
  };

  window.addEventListener('online', handleOnline);

  return () => {
    window.removeEventListener('online', handleOnline);
  };
}

// ---------------------------------------------------------------------
// Public: permanently delete a customer (and, via the database's
// ON DELETE CASCADE foreign key, all of their transactions). Requires
// an online connection — see the module note at the top of this file.
// ---------------------------------------------------------------------
export async function deleteCustomerOnline(customerId) {
  const { error } = await supabase.from('customers').delete().eq('id', customerId);
  if (error) throw error;
  return true;
}

// ---------------------------------------------------------------------
// Public: update a customer's credit limit directly in Supabase.
// Requires an online connection — see the module note at the top of
// this file.
// ---------------------------------------------------------------------
export async function updateCreditLimitOnline(customerId, newCreditLimit) {
  const { data, error } = await supabase
    .from('customers')
    .update({ credit_limit: newCreditLimit })
    .eq('id', customerId)
    .select()
    .single();
  if (error) throw error;
  return data;
}
