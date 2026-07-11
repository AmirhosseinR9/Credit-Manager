import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { supabase } from './supabaseClient';
import {
  formatCurrency,
  parseCurrencyInput,
  normalizeDigits,
  calculateCustomerStatus,
  getStatusVisuals,
  formatDisplayDate,
  daysAgoLabel,
  customerMatchesSearch,
  sortCustomers,
  filterCustomersByColor,
  SORT_OPTIONS,
  COLOR_FILTER_OPTIONS,
} from './businessLogic';
import {
  isOnline,
  queueCreateCustomer,
  queueCreateTransaction,
  getLocalCustomersCache,
  getLocalTransactionsCache,
  saveServerSnapshot,
  getServerSnapshot,
  syncQueue,
  getPendingCount,
  registerAutoSync,
  deleteCustomerOnline,
  updateCreditLimitOnline,
} from './offlineSync';
import {
  translate,
  getStoredLanguage,
  setStoredLanguage,
  getStoredCalendar,
  setStoredCalendar,
} from './i18n';
import {
  verifyPin,
  changePin,
  refreshPinHashCache,
  ensureDefaultCacheSeeded,
  normalizePinInput,
  MAX_PIN_ATTEMPTS,
  getPinLockoutState,
  recordFailedPinAttempt,
  clearPinLockoutState,
} from './pin';
import {
  dateToJalali,
  jalaliToIsoString,
  jalaliMonthLength,
  JALALI_MONTH_NAMES_FA,
  JALALI_MONTH_NAMES_EN,
  GREGORIAN_MONTH_NAMES_FA,
  GREGORIAN_MONTH_NAMES_EN,
  WEEKDAY_NAMES_FA,
  WEEKDAY_NAMES_EN,
} from './jalali';

const TODAY_ISO = () => new Date().toISOString().slice(0, 10);

export default function App() {
  // -------------------------------------------------------------------
  // Language + calendar preference (Settings > General)
  // -------------------------------------------------------------------
  const [language, setLanguage] = useState(getStoredLanguage);
  const [calendar, setCalendar] = useState(getStoredCalendar);

  // t() resolves a translation key to the current-language string.
  // t.language is attached so helper functions (e.g. daysAgoLabel)
  // can branch on the active language without a second argument.
  const t = useCallback(
    (key) => translate(key, language),
    [language]
  );
  t.language = language;

  const isRtl = language === 'fa';

  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = isRtl ? 'rtl' : 'ltr';
  }, [language, isRtl]);

  const changeLanguage = useCallback((nextLanguage) => {
    setLanguage(nextLanguage);
    setStoredLanguage(nextLanguage);
  }, []);

  const changeCalendar = useCallback((nextCalendar) => {
    setCalendar(nextCalendar);
    setStoredCalendar(nextCalendar);
  }, []);

  const formatDate = useCallback(
    (isoDate) => formatDisplayDate(isoDate, language, calendar),
    [language, calendar]
  );

  // -------------------------------------------------------------------
  // Core data state
  // -------------------------------------------------------------------
  const [customers, setCustomers] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  // -------------------------------------------------------------------
  // Navigation state: 'list' | 'customerDetail' | 'addCustomer' | 'settings'
  // -------------------------------------------------------------------
  const [view, setView] = useState('list');
  const [selectedCustomerId, setSelectedCustomerId] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);

  // -------------------------------------------------------------------
  // Search, sort, and color filter (home screen)
  // -------------------------------------------------------------------
  const [searchTerm, setSearchTerm] = useState('');
  const [sortBy, setSortBy] = useState(null); // null = default red-first ordering
  const [colorFilter, setColorFilter] = useState('all');

  // -------------------------------------------------------------------
  // Connectivity + sync state
  // -------------------------------------------------------------------
  const [online, setOnline] = useState(isOnline());
  const [pendingCount, setPendingCount] = useState(getPendingCount());
  const [syncBanner, setSyncBanner] = useState('');

  // -------------------------------------------------------------------
  // Toast notifications (auto-dismiss)
  // -------------------------------------------------------------------
  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);

  const showToast = useCallback((message, kind = 'info') => {
    setToast({ message, kind });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 3500);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  // -------------------------------------------------------------------
  // Owner PIN gate — STRICT, IN-MEMORY-ONLY MODEL
  //
  // `isAuthorized` lives ONLY in this React state. It is never read
  // from or written to localStorage/sessionStorage, so refreshing the
  // page, closing the tab, or restarting the app/PWA always resets it
  // back to false. requireOwner() must be called again for every
  // single protected action, even multiple times in the same minute —
  // there is no "stay unlocked for this session" behavior anymore.
  //
  // The PIN hash itself (separate from this authorization flag) IS
  // cached in localStorage by pin.js, purely so verification can work
  // offline — that cache has nothing to do with whether the CURRENT
  // user is currently authorized.
  // -------------------------------------------------------------------
  const [isAuthorized, setIsAuthorized] = useState(false);
  // pinRequest: { onSuccess: fn } | null — when set, the PIN modal shows.
  const [pinRequest, setPinRequest] = useState(null);

  // One-time bootstrap: make sure a default PIN hash is cached locally
  // (so the very first PIN prompt works even if this device has never
  // reached Supabase yet), then opportunistically refresh the cache
  // from Supabase whenever we're online.
  useEffect(() => {
    ensureDefaultCacheSeeded();
    if (isOnline()) {
      refreshPinHashCache();
    }
  }, []);

  /**
   * ALWAYS opens the PIN modal and runs `action` only after a correct
   * PIN is entered — there is no "already unlocked" shortcut. This is
   * intentional: Advanced Settings entry and customer deletion must
   * both re-prompt every time, per the security requirement.
   */
  const requireOwner = useCallback((action) => {
    setPinRequest({ onSuccess: action });
  }, []);

  const handlePinSuccess = useCallback(() => {
    setIsAuthorized(true);
    const action = pinRequest?.onSuccess;
    setPinRequest(null);
    if (action) action();
    // Reset back to "not authorized" right after use. The brief
    // `true` pulse above exists only in case some action wants to
    // read isAuthorized synchronously; nothing in this app currently
    // depends on it remaining true, since every protected action goes
    // through requireOwner() again next time regardless.
    setIsAuthorized(false);
  }, [pinRequest]);

  const handlePinCancel = useCallback(() => {
    setPinRequest(null);
  }, []);

  // -------------------------------------------------------------------
  // Load data from Supabase, merged with any locally-queued (offline)
  // customers that have not yet synced.
  // -------------------------------------------------------------------
  const loadData = useCallback(async () => {
    setLoadError('');
    try {
      const [customersRes, transactionsRes] = await Promise.all([
        supabase.from('customers').select('*').order('created_at', { ascending: false }),
        supabase.from('transactions').select('*').order('date', { ascending: true }),
      ]);

      if (customersRes.error) throw customersRes.error;
      if (transactionsRes.error) throw transactionsRes.error;

      const serverCustomers = customersRes.data || [];
      const serverTransactions = transactionsRes.data || [];

      // Remember this as the latest known-good server state, so it can
      // be shown as a read-only fallback the next time the app can't
      // reach Supabase at all (e.g. offline right after a restart).
      saveServerSnapshot(serverCustomers, serverTransactions);

      const localCustomers = getLocalCustomersCache();
      const localTransactions = getLocalTransactionsCache();
      setCustomers([...localCustomers, ...serverCustomers]);
      setTransactions([...serverTransactions, ...localTransactions]);
    } catch (err) {
      console.error('خطا در بارگذاری اطلاعات:', err);
      setLoadError(t('loadError'));
      // Fall back to the last data we actually saw from the server,
      // merged with anything still waiting in the offline queue, so
      // the shop owner keeps seeing their real customer list and
      // balances instead of an empty screen.
      const snapshot = getServerSnapshot();
      const localCustomers = getLocalCustomersCache();
      const localTransactions = getLocalTransactionsCache();
      setCustomers([...localCustomers, ...snapshot.customers]);
      setTransactions([...snapshot.transactions, ...localTransactions]);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // -------------------------------------------------------------------
  // Keep the local read-cache mirrored to whatever is currently shown,
  // so it stays fresh continuously (not just at the moment loadData()
  // runs) — e.g. right after an online create/payment succeeds. Only
  // server-confirmed rows (never still-pending local ones) are stored,
  // since pending items are already tracked separately via the offline
  // queue and would otherwise be double-counted on the next load.
  // -------------------------------------------------------------------
  useEffect(() => {
    if (loading) return;
    const confirmedCustomers = customers.filter((c) => !c._pendingSync);
    const confirmedTransactions = transactions.filter((tr) => !tr._pendingSync);
    saveServerSnapshot(confirmedCustomers, confirmedTransactions);
  }, [customers, transactions, loading]);

  // -------------------------------------------------------------------
  // Online/offline detection + automatic background sync
  // -------------------------------------------------------------------
  useEffect(() => {
    const handleOnline = () => {
      setOnline(true);
      // Refresh the PIN hash cache whenever we come back online, so
      // a PIN change made on another device propagates here too.
      refreshPinHashCache();
    };
    const handleOffline = () => setOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    const unregister = registerAutoSync(async (result) => {
      setPendingCount(getPendingCount());
      if (result.success > 0) {
        setSyncBanner(
          `${result.success.toLocaleString(language === 'en' ? 'en-US' : 'fa-IR')} ${t('syncedCountSuffix')}`
        );
        await loadData();
        setTimeout(() => setSyncBanner(''), 4000);
      }
    });
    return unregister;
  }, [loadData, language, t]);

  // Try an opportunistic sync whenever the app starts, in case items
  // were queued during a previous offline session.
  useEffect(() => {
    (async () => {
      if (isOnline() && getPendingCount() > 0) {
        const result = await syncQueue();
        setPendingCount(getPendingCount());
        if (result.success > 0) {
          await loadData();
        }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // -------------------------------------------------------------------
  // Create a new customer. Goes straight to Supabase when online,
  // or into the offline queue (with optimistic local display) when
  // not. If an initial debt amount is supplied, a matching "debt"
  // transaction is created immediately afterward.
  //
  // Phone number is OPTIONAL: if left blank, we send `null` (never an
  // empty string) so the database's UNIQUE constraint on phone works
  // correctly — PostgreSQL allows unlimited NULLs under a UNIQUE
  // constraint, but treats '' as a real, comparable value that would
  // collide the second time someone left the field blank.
  // -------------------------------------------------------------------
  const createCustomer = useCallback(
    async ({ full_name, phone, initial_debt }) => {
      const trimmedName = full_name.trim();
      const trimmedPhone = phone.trim();
      const phoneToSave = trimmedPhone === '' ? null : trimmedPhone;

      if (!trimmedName) {
        showToast(t('pleaseEnterName'), 'error');
        return { ok: false };
      }

      const initialDebtNum = initial_debt ? parseCurrencyInput(initial_debt) : 0;
      if (initialDebtNum < 0) {
        showToast(t('negativeNotAllowed'), 'error');
        return { ok: false };
      }

      if (!isOnline()) {
        const localCustomer = queueCreateCustomer({
          full_name: trimmedName,
          phone: phoneToSave,
          credit_limit: 0,
        });
        setCustomers((prev) => [localCustomer, ...prev]);

        if (initialDebtNum > 0) {
          const localTransaction = queueCreateTransaction({
            customer_id: localCustomer.id,
            amount: initialDebtNum,
            type: 'debt',
            description: t('initialDebtLabel'),
            date: TODAY_ISO(),
            is_correction: false,
          });
          setTransactions((prev) => [...prev, localTransaction]);
        }

        setPendingCount(getPendingCount());
        showToast(t('offlineCustomerQueued'), 'info');
        return { ok: true, customer: localCustomer };
      }

      try {
        const { data, error } = await supabase
          .from('customers')
          .insert({
            full_name: trimmedName,
            phone: phoneToSave,
            credit_limit: 0,
          })
          .select()
          .single();

        if (error) {
          // Postgres unique_violation error code is '23505'. Give a
          // specific, friendly message for the one case a shop owner
          // can actually act on (duplicate phone number) instead of a
          // generic server-error toast.
          if (error.code === '23505') {
            showToast(t('phoneAlreadyUsed'), 'error');
            return { ok: false };
          }
          throw error;
        }

        setCustomers((prev) => [data, ...prev]);

        if (initialDebtNum > 0) {
          const { data: debtData, error: debtError } = await supabase
            .from('transactions')
            .insert({
              customer_id: data.id,
              amount: initialDebtNum,
              type: 'debt',
              description: t('initialDebtLabel'),
              date: TODAY_ISO(),
              is_correction: false,
            })
            .select()
            .single();

          if (debtError) {
            // The customer was created successfully but the initial
            // debt failed — surface this clearly rather than silently
            // dropping it, so the owner knows to add it manually.
            console.error('خطا در ثبت بدهی اولیه:', debtError);
            showToast(t('customerCreated') + ' ' + t('genericServerError'), 'error');
            return { ok: true, customer: data };
          }

          setTransactions((prev) => [...prev, debtData]);
        }

        showToast(t('customerCreated'), 'success');
        return { ok: true, customer: data };
      } catch (err) {
        console.error('خطا در ثبت مشتری:', err);
        showToast(t('genericServerError'), 'error');
        return { ok: false };
      }
    },
    [showToast, t]
  );

  // -------------------------------------------------------------------
  // Create a new transaction (debt or payment) for a customer.
  // Validates that the resulting balance never becomes a negative,
  // impossible state (e.g. a payment larger than the current debt).
  // -------------------------------------------------------------------
  const createTransaction = useCallback(
    async ({ customer_id, amount, type, description, date, is_correction }) => {
      const amountNum = parseCurrencyInput(amount);

      if (!amountNum || amountNum <= 0) {
        showToast(t('amountMustBePositive'), 'error');
        return { ok: false };
      }

      const customerTransactions = transactions.filter((tr) => tr.customer_id === customer_id);
      const { balance } = calculateCustomerStatus(customerTransactions);

      if (type === 'payment' && !is_correction && amountNum > balance) {
        showToast(
          `${t('paymentExceedsBalance')} (${formatCurrency(balance)} ${t('toman')})`,
          'error'
        );
        return { ok: false };
      }

      const payload = {
        customer_id,
        amount: amountNum,
        type,
        description: (description || '').trim(),
        date: date || TODAY_ISO(),
        is_correction: !!is_correction,
      };

      if (!isOnline()) {
        const localTransaction = queueCreateTransaction(payload);
        setTransactions((prev) => [...prev, localTransaction]);
        setPendingCount(getPendingCount());
        showToast(t('offlineTransactionQueued'), 'info');
        return { ok: true, transaction: localTransaction };
      }

      try {
        const { data, error } = await supabase.from('transactions').insert(payload).select().single();
        if (error) throw error;

        setTransactions((prev) => [...prev, data]);
        showToast(type === 'debt' ? t('debtRecorded') : t('paymentRecorded'), 'success');
        return { ok: true, transaction: data };
      } catch (err) {
        console.error('خطا در ثبت تراکنش:', err);
        showToast(t('genericServerError'), 'error');
        return { ok: false };
      }
    },
    [transactions, showToast, t]
  );

  // -------------------------------------------------------------------
  // Issue a correction: creates an opposite, offsetting transaction
  // instead of editing or deleting the original (no hard deletes).
  // ‌- Correcting a "debt" -> creates a correction "payment" of the
  //   same amount (cancels the debt out).
  // ‌- Correcting a "payment" -> creates a correction "debt" of the
  //   same amount (cancels the payment out).
  // Gated behind the Owner PIN every time, since corrections alter
  // the financial record even though they don't delete history.
  // -------------------------------------------------------------------
  const issueCorrectionInner = useCallback(
    async (originalTransaction) => {
      const oppositeType = originalTransaction.type === 'debt' ? 'payment' : 'debt';

      // Corrections never edit or delete the original transaction —
      // they append an offsetting entry (see the ledger/audit note in
      // schema.sql). By default that offsetting entry matches the
      // original amount exactly. But when correcting a DEBT with an
      // offsetting PAYMENT, that payment can never be allowed to
      // exceed what the customer currently owes in total, or the
      // balance would go negative — an impossible state this app
      // guarantees never happens (see businessLogic.js). If this
      // specific debt has already been partially (or fully) paid down
      // through the normal FIFO payment pool, only the portion that is
      // still actually outstanding needs to be corrected.
      let correctionAmount = originalTransaction.amount;

      if (oppositeType === 'payment') {
        const customerTransactions = transactions.filter(
          (tr) => tr.customer_id === originalTransaction.customer_id
        );
        const { balance } = calculateCustomerStatus(customerTransactions);
        correctionAmount = Math.min(originalTransaction.amount, balance);

        if (correctionAmount <= 0) {
          showToast(t('correctionNotNeeded'), 'info');
          return { ok: false };
        }
      }

      const isPartial = correctionAmount < originalTransaction.amount;

      const payload = {
        customer_id: originalTransaction.customer_id,
        amount: correctionAmount,
        type: oppositeType,
        description: `${t('correctionForTransactionOn')} ${formatDate(originalTransaction.date)}`,
        date: TODAY_ISO(),
        is_correction: true,
      };

      if (!isOnline()) {
        const localTransaction = queueCreateTransaction(payload);
        setTransactions((prev) => [...prev, localTransaction]);
        setPendingCount(getPendingCount());
        showToast(
          isPartial
            ? `${t('offlineCorrectionQueued')} ${t('partialCorrectionNote')}`
            : t('offlineCorrectionQueued'),
          'info'
        );
        return { ok: true };
      }

      try {
        const { data, error } = await supabase.from('transactions').insert(payload).select().single();
        if (error) throw error;

        setTransactions((prev) => [...prev, data]);
        showToast(
          isPartial ? `${t('correctionRecorded')} ${t('partialCorrectionNote')}` : t('correctionRecorded'),
          'success'
        );
        return { ok: true };
      } catch (err) {
        console.error('خطا در ثبت سند اصلاحی:', err);
        showToast(t('correctionFailed'), 'error');
        return { ok: false };
      }
    },
    [showToast, t, formatDate, transactions]
  );

  const issueCorrection = useCallback(
    (originalTransaction) => {
      return new Promise((resolve) => {
        requireOwner(async () => {
          const result = await issueCorrectionInner(originalTransaction);
          resolve(result);
        });
      });
    },
    [requireOwner, issueCorrectionInner]
  );

  // -------------------------------------------------------------------
  // Delete a customer (and, via DB cascade, all their transactions).
  // Gated behind the Owner PIN EVERY TIME and requires an online
  // connection — deletion is never queued for offline sync, to avoid
  // conflicts with cascading deletes and any of that customer's
  // transactions that might still be queued locally.
  // -------------------------------------------------------------------
  const deleteCustomerInner = useCallback(
    async (customerId) => {
      if (!isOnline()) {
        showToast(t('deleteRequiresOnline'), 'error');
        return { ok: false };
      }
      try {
        await deleteCustomerOnline(customerId);
        setCustomers((prev) => prev.filter((c) => c.id !== customerId));
        setTransactions((prev) => prev.filter((tr) => tr.customer_id !== customerId));
        if (selectedCustomerId === customerId) {
          setView('list');
          setSelectedCustomerId(null);
        }
        showToast(t('customerDeleted'), 'success');
        return { ok: true };
      } catch (err) {
        console.error('خطا در حذف مشتری:', err);
        showToast(t('deleteFailed'), 'error');
        return { ok: false };
      }
    },
    [showToast, t, selectedCustomerId]
  );

  const deleteCustomer = useCallback(
    (customerId) => {
      requireOwner(() => {
        deleteCustomerInner(customerId);
      });
    },
    [requireOwner, deleteCustomerInner]
  );

  // -------------------------------------------------------------------
  // Update a customer's credit limit (Settings > Advanced > Credit
  // Limit Manager). The Advanced Settings screen itself already
  // requires the PIN to enter, so this action isn't re-gated again
  // inside the screen — entering Advanced Settings IS the gate.
  // -------------------------------------------------------------------
  const updateCreditLimit = useCallback(
    async (customerId, newLimit) => {
      if (!isOnline()) {
        showToast(t('creditLimitRequiresOnline'), 'error');
        return { ok: false };
      }
      try {
        const updated = await updateCreditLimitOnline(customerId, newLimit);
        setCustomers((prev) => prev.map((c) => (c.id === customerId ? { ...c, ...updated } : c)));
        showToast(t('creditLimitUpdated'), 'success');
        return { ok: true, customer: updated };
      } catch (err) {
        console.error('خطا در به‌روزرسانی سقف اعتبار:', err);
        showToast(t('creditLimitUpdateFailed'), 'error');
        return { ok: false };
      }
    },
    [showToast, t]
  );

  // -------------------------------------------------------------------
  // Change the owner PIN (Settings > Advanced). Requires an online
  // connection since the new hash must reach Supabase.
  // -------------------------------------------------------------------
  const handleChangePin = useCallback(
    async (newPin) => {
      if (!isOnline()) {
        showToast(t('pinChangeRequiresOnline'), 'error');
        return { ok: false };
      }
      try {
        await changePin(newPin);
        showToast(t('pinChanged'), 'success');
        return { ok: true };
      } catch (err) {
        console.error('خطا در تغییر رمز مالک:', err);
        showToast(t('genericServerError'), 'error');
        return { ok: false };
      }
    },
    [showToast, t]
  );

  // -------------------------------------------------------------------
  // Manual "sync now" trigger, e.g. from a button in the header.
  // -------------------------------------------------------------------
  const handleManualSync = useCallback(async () => {
    if (!isOnline()) {
      showToast(t('noInternet'), 'error');
      return;
    }
    const result = await syncQueue();
    setPendingCount(getPendingCount());
    if (result.success > 0) {
      showToast(
        `${result.success.toLocaleString(language === 'en' ? 'en-US' : 'fa-IR')} ${t('syncedCountSuffix')}`,
        'success'
      );
      await loadData();
    } else if (result.failed > 0) {
      showToast(t('syncSomeFailed'), 'error');
    } else {
      showToast(t('nothingToSync'), 'info');
    }
  }, [showToast, loadData, t, language]);

  // -------------------------------------------------------------------
  // Derived: every customer enriched with balance + FIFO color status
  // + lastDebtDate (for sorting).
  // -------------------------------------------------------------------
  const customersWithStatus = useMemo(() => {
    return customers.map((customer) => {
      const customerTransactions = transactions.filter((tr) => tr.customer_id === customer.id);
      const status = calculateCustomerStatus(customerTransactions);
      return { ...customer, ...status };
    });
  }, [customers, transactions]);

  // -------------------------------------------------------------------
  // Derived: search-filtered, color-filtered, then sorted list for
  // the home screen. Order of operations: search narrows first (it's
  // the most specific intent), then the color filter, then sorting is
  // applied to whatever remains.
  // -------------------------------------------------------------------
  const filteredCustomers = useMemo(() => {
    let list = customersWithStatus;
    if (searchTerm.trim()) {
      list = list.filter((c) => customerMatchesSearch(c, searchTerm));
    }
    list = filterCustomersByColor(list, colorFilter);
    list = sortCustomers(list, sortBy);
    return list;
  }, [customersWithStatus, searchTerm, colorFilter, sortBy]);

  // -------------------------------------------------------------------
  // Derived: the currently selected customer (for detail view) and
  // their transaction history, newest first.
  // -------------------------------------------------------------------
  const selectedCustomer = useMemo(
    () => customersWithStatus.find((c) => c.id === selectedCustomerId) || null,
    [customersWithStatus, selectedCustomerId]
  );

  const selectedCustomerTransactions = useMemo(() => {
    if (!selectedCustomerId) return [];
    return transactions
      .filter((tr) => tr.customer_id === selectedCustomerId)
      .slice()
      .sort((a, b) => new Date(b.date) - new Date(a.date) || new Date(b.created_at) - new Date(a.created_at));
  }, [transactions, selectedCustomerId]);

  // -------------------------------------------------------------------
  // Navigation helpers
  // -------------------------------------------------------------------
  const openCustomer = useCallback((customerId) => {
    setSelectedCustomerId(customerId);
    setView('customerDetail');
  }, []);

  const goToList = useCallback(() => {
    setView('list');
    setSelectedCustomerId(null);
  }, []);

  const goToAddCustomer = useCallback(() => {
    setView('addCustomer');
  }, []);

  const goToSettings = useCallback(() => {
    setMenuOpen(false);
    setView('settings');
  }, []);

  const goHomeFromMenu = useCallback(() => {
    setMenuOpen(false);
    goToList();
  }, [goToList]);

  // -------------------------------------------------------------------
  // Add-transaction modal state (shared between debt/payment entry)
  // -------------------------------------------------------------------
  const [transactionModal, setTransactionModal] = useState(null); // { type: 'debt' | 'payment' } | null

  const openTransactionModal = useCallback((type) => {
    setTransactionModal({ type });
  }, []);

  const closeTransactionModal = useCallback(() => {
    setTransactionModal(null);
  }, []);

  // ===================================================================
  // RENDER
  // ===================================================================
  const headerTitle =
    view === 'list'
      ? t('appTitle')
      : view === 'addCustomer'
      ? t('addNewCustomer')
      : view === 'settings'
      ? t('settingsTitle')
      : selectedCustomer
      ? selectedCustomer.full_name
      : t('home');

  return (
    <div dir={isRtl ? 'rtl' : 'ltr'} className="min-h-screen bg-slate-50 font-sans text-slate-900">
      <Header
        t={t}
        online={online}
        pendingCount={pendingCount}
        onSyncNow={handleManualSync}
        onBack={view === 'customerDetail' || view === 'addCustomer' || view === 'settings' ? goToList : null}
        onMenuOpen={() => setMenuOpen(true)}
        title={headerTitle}
        language={language}
      />

      <SideMenu
        t={t}
        open={menuOpen}
        isRtl={isRtl}
        onClose={() => setMenuOpen(false)}
        onGoHome={goHomeFromMenu}
        onGoSettings={goToSettings}
      />

      {syncBanner && (
        <div className="bg-emerald-600 text-white text-center text-sm py-2 px-3">{syncBanner}</div>
      )}

      {!online && (
        <div className="bg-amber-500 text-white text-center text-sm py-2 px-3 font-medium">
          {t('offlineBanner')}
        </div>
      )}

      <main className="max-w-2xl mx-auto px-3 pb-28 pt-3">
        {loading && <LoadingState t={t} />}

        {!loading && loadError && (
          <div className="bg-rose-50 border border-rose-200 text-rose-700 rounded-2xl p-4 mb-3 text-sm">
            {loadError}
          </div>
        )}

        {!loading && view === 'list' && (
          <CustomerListView
            t={t}
            customers={filteredCustomers}
            searchTerm={searchTerm}
            onSearchChange={setSearchTerm}
            sortBy={sortBy}
            onSortChange={setSortBy}
            colorFilter={colorFilter}
            onColorFilterChange={setColorFilter}
            onOpenCustomer={openCustomer}
            onDeleteCustomer={deleteCustomer}
          />
        )}

        {!loading && view === 'addCustomer' && (
          <AddCustomerView
            t={t}
            onSubmit={async (data) => {
              const result = await createCustomer(data);
              if (result.ok) {
                goToList();
              }
            }}
            onCancel={goToList}
          />
        )}

        {!loading && view === 'customerDetail' && selectedCustomer && (
          <CustomerDetailView
            t={t}
            language={language}
            calendar={calendar}
            formatDate={formatDate}
            customer={selectedCustomer}
            transactionsList={selectedCustomerTransactions}
            onAddDebt={() => openTransactionModal('debt')}
            onAddPayment={() => openTransactionModal('payment')}
            onIssueCorrection={issueCorrection}
          />
        )}

        {!loading && view === 'customerDetail' && !selectedCustomer && (
          <div className="text-center text-slate-500 py-16">{t('customerNotFound')}</div>
        )}

        {!loading && view === 'settings' && (
          <SettingsView
            t={t}
            language={language}
            calendar={calendar}
            onChangeLanguage={changeLanguage}
            onChangeCalendar={changeCalendar}
            customers={customersWithStatus}
            onUpdateCreditLimit={updateCreditLimit}
            onChangePin={handleChangePin}
            showToast={showToast}
            requireOwner={requireOwner}
          />
        )}
      </main>

      {view === 'list' && (
        <button
          type="button"
          onClick={goToAddCustomer}
          className="fixed bottom-6 inset-x-0 mx-auto w-fit bg-teal-700 hover:bg-teal-800 active:bg-teal-900 text-white rounded-full shadow-lg shadow-teal-900/20 px-7 py-4 text-base font-semibold flex items-center gap-2"
        >
          <span className="text-2xl leading-none">+</span>
          <span>{t('newCustomer')}</span>
        </button>
      )}

      {transactionModal && selectedCustomer && (
        <AddTransactionModal
          t={t}
          language={language}
          calendar={calendar}
          type={transactionModal.type}
          customer={selectedCustomer}
          onClose={closeTransactionModal}
          onSubmit={async (data) => {
            const result = await createTransaction({
              customer_id: selectedCustomer.id,
              ...data,
            });
            if (result.ok) {
              closeTransactionModal();
            }
            return result;
          }}
        />
      )}

      {pinRequest && (
        <PinModal
          t={t}
          onSuccess={handlePinSuccess}
          onCancel={handlePinCancel}
        />
      )}

      {toast && <Toast message={toast.message} kind={toast.kind} />}
    </div>
  );
}

// =======================================================================
// HEADER
// =======================================================================
function Header({ t, online, pendingCount, onSyncNow, onBack, onMenuOpen, title, language }) {
  return (
    <header className="bg-teal-800 text-white sticky top-0 z-30 shadow-sm">
      <div className="max-w-2xl mx-auto px-3 py-3 flex items-center gap-2">
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            aria-label={t('back')}
            className="w-11 h-11 flex items-center justify-center rounded-full hover:bg-teal-700 active:bg-teal-600 text-2xl shrink-0"
          >
            ←
          </button>
        ) : (
          <button
            type="button"
            onClick={onMenuOpen}
            aria-label={t('menu')}
            className="w-11 h-11 flex items-center justify-center rounded-full hover:bg-teal-700 active:bg-teal-600 shrink-0"
          >
            <HamburgerIcon />
          </button>
        )}

        <h1 className="text-lg font-bold truncate flex-1">{title}</h1>

        <div className="flex items-center gap-1 shrink-0">
          <span
            className={'w-2.5 h-2.5 rounded-full ' + (online ? 'bg-emerald-400' : 'bg-amber-400')}
            title={online ? t('online') : t('offline')}
          />
          {pendingCount > 0 && (
            <button
              type="button"
              onClick={onSyncNow}
              className="text-xs bg-teal-700 hover:bg-teal-600 rounded-full px-2.5 py-1.5 font-medium mx-1"
            >
              {pendingCount.toLocaleString(language === 'en' ? 'en-US' : 'fa-IR')} {t('pendingCountSuffix')}
            </button>
          )}
        </div>
      </div>
    </header>
  );
}

function HamburgerIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4 6h16M4 12h16M4 18h16"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

// =======================================================================
// SIDE MENU (slide-out hamburger menu)
// =======================================================================
function SideMenu({ t, open, isRtl, onClose, onGoHome, onGoSettings }) {
  const sideClass = isRtl ? 'right-0' : 'left-0';
  const translateClosed = isRtl ? 'translate-x-full' : '-translate-x-full';

  return (
    <>
      <div
        className={
          'fixed inset-0 z-40 bg-black/40 transition-opacity ' +
          (open ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none')
        }
        onClick={onClose}
        aria-hidden="true"
      />

      <nav
        className={
          'fixed top-0 ' +
          sideClass +
          ' z-50 h-full w-72 max-w-[80vw] bg-white shadow-2xl transition-transform duration-200 flex flex-col ' +
          (open ? 'translate-x-0' : translateClosed)
        }
        aria-label={t('menu')}
      >
        <div className="bg-teal-800 text-white px-4 py-5 flex items-center justify-between">
          <span className="font-bold text-base">{t('menu')}</span>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('close')}
            className="w-9 h-9 flex items-center justify-center rounded-full hover:bg-teal-700 text-xl"
          >
            ×
          </button>
        </div>

        <div className="flex flex-col p-3 gap-1.5">
          <button
            type="button"
            onClick={onGoHome}
            className="flex items-center gap-3 w-full text-right rtl:text-right ltr:text-left px-4 py-3.5 rounded-xl hover:bg-slate-100 active:bg-slate-200 font-medium text-base"
          >
            <HomeIcon />
            <span>{t('home')}</span>
          </button>

          <button
            type="button"
            onClick={onGoSettings}
            className="flex items-center gap-3 w-full text-right rtl:text-right ltr:text-left px-4 py-3.5 rounded-xl hover:bg-slate-100 active:bg-slate-200 font-medium text-base"
          >
            <SettingsIcon />
            <span>{t('settings')}</span>
          </button>
        </div>

        <div className="mt-auto p-4">
          <p className="text-xs text-slate-400">{t('menuOwnerHint')}</p>
        </div>
      </nav>
    </>
  );
}

function HomeIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0 text-teal-700">
      <path
        d="M4 11.5L12 4l8 7.5M6 9.5V19a1 1 0 001 1h3.5v-5a1.5 1.5 0 013 0v5H17a1 1 0 001-1V9.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SettingsIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0 text-teal-700">
      <path
        d="M12 15a3 3 0 100-6 3 3 0 000 6z"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path
        d="M19.4 13.5a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V19.5a2 2 0 11-4 0v-.09a1.65 1.65 0 00-1.08-1.51 1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H4.5a2 2 0 110-4h.09A1.65 1.65 0 006.1 8.6a1.65 1.65 0 00-.33-1.82l-.06-.06A2 2 0 118.54 3.9l.06.06a1.65 1.65 0 001.82.33H10.5a1.65 1.65 0 001-1.51V2.5a2 2 0 114 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V8.6a1.65 1.65 0 001.51 1h.18a2 2 0 110 4h-.09a1.65 1.65 0 00-1.51 1z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4 7h16M9 7V5a1 1 0 011-1h4a1 1 0 011 1v2m2 0l-.8 12.2a2 2 0 01-2 1.8H8.8a2 2 0 01-2-1.8L6 7h12z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="1.8" />
      <path d="M21 21l-4.3-4.3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function CalendarIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="text-slate-400 shrink-0">
      <rect x="3" y="5" width="18" height="16" rx="2" stroke="currentColor" strokeWidth="1.6" />
      <path d="M3 9h18M8 3v4M16 3v4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function ChevronIcon({ direction = 'down' }) {
  const rotation = { down: 0, up: 180, prev: 90, next: -90 }[direction] || 0;
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      style={{ transform: `rotate(${rotation}deg)` }}
    >
      <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// =======================================================================
// LOADING STATE
// =======================================================================
function LoadingState({ t }) {
  return (
    <div className="flex flex-col items-center justify-center py-20 text-slate-500 gap-3">
      <div className="w-10 h-10 border-4 border-teal-200 border-t-teal-700 rounded-full animate-spin" />
      <p className="text-sm">{t('loadingData')}</p>
    </div>
  );
}

// =======================================================================
// TOAST
// =======================================================================
function Toast({ message, kind }) {
  const colorClass =
    kind === 'success' ? 'bg-emerald-700' : kind === 'error' ? 'bg-rose-700' : 'bg-slate-800';

  return (
    <div className="fixed bottom-24 inset-x-0 z-50 px-4 flex justify-center">
      <div className={'text-white rounded-2xl shadow-lg px-4 py-3 text-sm text-center max-w-md ' + colorClass}>
        {message}
      </div>
    </div>
  );
}

// =======================================================================
// PIN MODAL — owner-only action gate, with brute-force lockout.
//
// Security behavior:
// - Every digit entered is checked once 4 digits are present.
// - 3 consecutive WRONG attempts locks the keypad for 60 seconds.
//   The countdown is shown to the user.
// - The failed-attempt count and lock expiry are PERSISTED (via
//   pin.js, in localStorage) rather than kept only in this
//   component's own state. This is intentionally different from the
//   `isAuthorized` flag in the parent component, which always resets
//   by design: that flag decides whether an action is currently
//   allowed, while this lockout state is the actual brute-force
//   guard, and must survive the modal being closed/reopened (e.g. via
//   Cancel) or the page being reloaded — otherwise someone could
//   reset their attempt count for free and guess indefinitely.
// - A correct PIN at any point (when not locked) immediately succeeds
//   and clears the persisted attempt counter.
// =======================================================================
function PinModal({ t, onSuccess, onCancel }) {
  const [digits, setDigits] = useState('');
  const [error, setError] = useState('');
  const [shake, setShake] = useState(false);
  const [checking, setChecking] = useState(false);
  // Seeded from persisted storage on mount, so a lockout already in
  // progress (from a previous mount of this modal, or a previous page
  // load) is respected immediately instead of starting back at zero.
  const [failedAttempts, setFailedAttempts] = useState(() => getPinLockoutState().failedAttempts);
  const [lockedUntil, setLockedUntil] = useState(() => getPinLockoutState().lockedUntil); // timestamp (ms) or null
  const [remainingSeconds, setRemainingSeconds] = useState(0);

  const isLocked = lockedUntil !== null && Date.now() < lockedUntil;

  // Countdown ticker while locked.
  useEffect(() => {
    if (!lockedUntil) return;
    const tick = () => {
      const remainingMs = lockedUntil - Date.now();
      if (remainingMs <= 0) {
        setLockedUntil(null);
        setFailedAttempts(0);
        setRemainingSeconds(0);
        clearPinLockoutState();
      } else {
        setRemainingSeconds(Math.ceil(remainingMs / 1000));
      }
    };
    tick();
    const interval = setInterval(tick, 250);
    return () => clearInterval(interval);
  }, [lockedUntil]);

  const handleKeyPress = useCallback(
    (digit) => {
      if (isLocked || checking) return;
      if (digits.length >= 4) return;
      const next = digits + digit;
      setError('');
      setDigits(next);

      if (next.length === 4) {
        setChecking(true);
        verifyPin(next).then((isValid) => {
          setChecking(false);
          if (isValid) {
            setFailedAttempts(0);
            setLockedUntil(null);
            clearPinLockoutState();
            onSuccess();
            return;
          }

          // Persist the failed attempt so it can't be wiped away by
          // closing/reopening this modal or reloading the page.
          const updatedLockout = recordFailedPinAttempt();
          setFailedAttempts(updatedLockout.failedAttempts);
          setShake(true);
          setTimeout(() => {
            setShake(false);
            setDigits('');
          }, 420);

          if (updatedLockout.lockedUntil) {
            setLockedUntil(updatedLockout.lockedUntil);
            setError(t('pinLockedMessage'));
          } else {
            const remaining = MAX_PIN_ATTEMPTS - updatedLockout.failedAttempts;
            setError(`${t('wrongPin')} (${remaining} ${t('pinAttemptsRemaining')})`);
          }
        });
      }
    },
    [digits, isLocked, checking, onSuccess, t]
  );

  const handleBackspace = useCallback(() => {
    if (isLocked || checking) return;
    setError('');
    setDigits((d) => d.slice(0, -1));
  }, [isLocked, checking]);

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 px-4">
      <div className="bg-white w-full max-w-sm rounded-3xl shadow-xl p-6 flex flex-col items-center gap-5">
        <div className="text-center">
          <h2 className="text-lg font-bold mb-1">{t('ownerPinTitle')}</h2>
          <p className="text-sm text-slate-500">
            {isLocked ? t('pinLockedTitle') : t('ownerPinPrompt')}
          </p>
        </div>

        {isLocked ? (
          <div className="flex flex-col items-center gap-2 py-2">
            <div className="text-3xl font-extrabold text-rose-600 ltr-nums" dir="ltr">
              {remainingSeconds}
            </div>
            <p className="text-sm text-slate-500">{t('seconds')}</p>
          </div>
        ) : (
          <div className={'flex items-center gap-3 ' + (shake ? 'animate-pulse' : '')}>
            {[0, 1, 2, 3].map((i) => (
              <span
                key={i}
                className={
                  'w-4 h-4 rounded-full border-2 ' +
                  (i < digits.length ? 'bg-teal-700 border-teal-700' : 'border-slate-300') +
                  (shake ? ' border-rose-500' : '')
                }
              />
            ))}
          </div>
        )}

        {error && !isLocked && <p className="text-rose-600 text-sm font-medium text-center -mt-2">{error}</p>}

        <div className="grid grid-cols-3 gap-3 w-full">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
            <button
              key={digit}
              type="button"
              disabled={isLocked || checking}
              onClick={() => handleKeyPress(digit)}
              className="h-16 rounded-2xl bg-slate-100 hover:bg-slate-200 active:bg-slate-300 text-xl font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {digit}
            </button>
          ))}
          <button
            type="button"
            onClick={onCancel}
            className="h-16 rounded-2xl bg-slate-50 hover:bg-slate-100 text-sm font-medium text-slate-500"
          >
            {t('cancel')}
          </button>
          <button
            type="button"
            disabled={isLocked || checking}
            onClick={() => handleKeyPress('0')}
            className="h-16 rounded-2xl bg-slate-100 hover:bg-slate-200 active:bg-slate-300 text-xl font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
          >
            0
          </button>
          <button
            type="button"
            disabled={isLocked || checking}
            onClick={handleBackspace}
            className="h-16 rounded-2xl bg-slate-50 hover:bg-slate-100 flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed"
            aria-label="backspace"
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M9 6h11v12H9l-5-6 5-6z"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinejoin="round"
              />
              <path d="M13 10l4 4m0-4l-4 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
}

// =======================================================================
// CUSTOMER LIST VIEW
// =======================================================================
function CustomerListView({
  t,
  customers,
  searchTerm,
  onSearchChange,
  sortBy,
  onSortChange,
  colorFilter,
  onColorFilterChange,
  onOpenCustomer,
  onDeleteCustomer,
}) {
  return (
    <div>
      <div className="mb-3 relative">
        <span className="absolute inset-y-0 right-4 rtl:right-4 ltr:right-auto ltr:left-4 flex items-center text-slate-400">
          <SearchIcon />
        </span>
        <input
          type="text"
          inputMode="search"
          value={searchTerm}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={t('searchPlaceholder')}
          className="w-full h-14 rounded-2xl border border-slate-200 bg-white pr-12 rtl:pr-12 rtl:pl-4 ltr:pl-12 ltr:pr-4 text-base placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500 shadow-sm"
        />
      </div>

      <SortFilterRow
        t={t}
        sortBy={sortBy}
        onSortChange={onSortChange}
        colorFilter={colorFilter}
        onColorFilterChange={onColorFilterChange}
      />

      {customers.length === 0 && (
        <div className="text-center text-slate-500 py-16 px-4">
          <p className="text-base">
            {colorFilter !== 'all' ? t('noCustomersMatchFilter') : t('noCustomersFound')}
          </p>
          {colorFilter === 'all' && <p className="text-sm mt-1">{t('addFirstCustomerHint')}</p>}
        </div>
      )}

      <ul className="flex flex-col gap-2.5">
        {customers.map((customer) => (
          <CustomerCard
            key={customer.id}
            t={t}
            customer={customer}
            onOpen={() => onOpenCustomer(customer.id)}
            onDelete={() => onDeleteCustomer(customer.id)}
          />
        ))}
      </ul>
    </div>
  );
}

// =======================================================================
// SORT & FILTER ROW — two small dropdown-style menus next to the
// search bar: sort order and status-color filter.
// =======================================================================
function SortFilterRow({ t, sortBy, onSortChange, colorFilter, onColorFilterChange }) {
  const [openMenu, setOpenMenu] = useState(null); // 'sort' | 'filter' | null
  const containerRef = useRef(null);

  useEffect(() => {
    if (!openMenu) return;
    const handleClickOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [openMenu]);

  const sortLabel = sortBy ? t(SORT_OPTIONS.find((o) => o.id === sortBy)?.labelKey) : t('sortLabel');
  const filterOption = COLOR_FILTER_OPTIONS.find((o) => o.id === colorFilter) || COLOR_FILTER_OPTIONS[0];
  const filterDotClass =
    colorFilter === 'green'
      ? 'bg-emerald-500'
      : colorFilter === 'yellow'
      ? 'bg-amber-500'
      : colorFilter === 'red'
      ? 'bg-rose-500'
      : null;

  return (
    <div ref={containerRef} className="flex items-center gap-2 mb-4">
      {/* Sort dropdown */}
      <div className="relative flex-1">
        <button
          type="button"
          onClick={() => setOpenMenu((m) => (m === 'sort' ? null : 'sort'))}
          className={
            'w-full h-11 rounded-xl border text-sm font-medium flex items-center justify-between px-3 gap-1 ' +
            (sortBy ? 'border-teal-300 bg-teal-50 text-teal-800' : 'border-slate-200 bg-white text-slate-600')
          }
        >
          <span className="truncate">{sortLabel}</span>
          <ChevronIcon direction={openMenu === 'sort' ? 'up' : 'down'} />
        </button>

        {openMenu === 'sort' && (
          <div className="absolute z-40 mt-1.5 w-full bg-white rounded-xl border border-slate-200 shadow-lg overflow-hidden">
            <button
              type="button"
              onClick={() => {
                onSortChange(null);
                setOpenMenu(null);
              }}
              className={
                'w-full text-right rtl:text-right ltr:text-left px-3.5 py-2.5 text-sm hover:bg-slate-50 ' +
                (!sortBy ? 'text-teal-700 font-semibold' : 'text-slate-600')
              }
            >
              {t('sortLabel')}
            </button>
            {SORT_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  onSortChange(opt.id);
                  setOpenMenu(null);
                }}
                className={
                  'w-full text-right rtl:text-right ltr:text-left px-3.5 py-2.5 text-sm hover:bg-slate-50 border-t border-slate-100 ' +
                  (sortBy === opt.id ? 'text-teal-700 font-semibold' : 'text-slate-600')
                }
              >
                {t(opt.labelKey)}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Color filter dropdown */}
      <div className="relative flex-1">
        <button
          type="button"
          onClick={() => setOpenMenu((m) => (m === 'filter' ? null : 'filter'))}
          className={
            'w-full h-11 rounded-xl border text-sm font-medium flex items-center justify-between px-3 gap-1 ' +
            (colorFilter !== 'all' ? 'border-teal-300 bg-teal-50 text-teal-800' : 'border-slate-200 bg-white text-slate-600')
          }
        >
          <span className="flex items-center gap-1.5 truncate">
            {filterDotClass && <span className={'w-2 h-2 rounded-full shrink-0 ' + filterDotClass} />}
            <span className="truncate">{t(filterOption.labelKey)}</span>
          </span>
          <ChevronIcon direction={openMenu === 'filter' ? 'up' : 'down'} />
        </button>

        {openMenu === 'filter' && (
          <div className="absolute z-40 mt-1.5 w-full bg-white rounded-xl border border-slate-200 shadow-lg overflow-hidden">
            {COLOR_FILTER_OPTIONS.map((opt) => {
              const dotClass =
                opt.id === 'green'
                  ? 'bg-emerald-500'
                  : opt.id === 'yellow'
                  ? 'bg-amber-500'
                  : opt.id === 'red'
                  ? 'bg-rose-500'
                  : null;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    onColorFilterChange(opt.id);
                    setOpenMenu(null);
                  }}
                  className={
                    'w-full text-right rtl:text-right ltr:text-left px-3.5 py-2.5 text-sm hover:bg-slate-50 flex items-center gap-2 ' +
                    (colorFilter === opt.id ? 'text-teal-700 font-semibold' : 'text-slate-600')
                  }
                >
                  {dotClass && <span className={'w-2 h-2 rounded-full shrink-0 ' + dotClass} />}
                  {t(opt.labelKey)}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function CustomerCard({ t, customer, onOpen, onDelete }) {
  const visuals = getStatusVisuals(customer.colorStatus);
  const isOverLimit = customer.credit_limit > 0 && customer.balance > customer.credit_limit;

  const handleDeleteClick = (e) => {
    e.stopPropagation();
    if (window.confirm(t('deleteCustomerConfirm'))) {
      onDelete();
    }
  };

  return (
    <li className="relative">
      <button
        type="button"
        onClick={onOpen}
        className="w-full text-right rtl:text-right ltr:text-left bg-white rounded-2xl border border-slate-200 shadow-sm hover:shadow-md active:scale-[0.99] transition-all p-4 pl-12 rtl:pl-12 rtl:pr-4 ltr:pr-12 ltr:pl-4 flex items-center gap-3"
      >
        <span className={'w-3 h-3 rounded-full shrink-0 ' + visuals.dotClass} aria-hidden="true" />

        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-900 truncate">{customer.full_name}</span>
            {customer._pendingSync && (
              <span className="text-[11px] bg-slate-100 text-slate-500 rounded-full px-2 py-0.5 shrink-0">
                {t('pendingSync')}
              </span>
            )}
          </div>
          <div className="text-sm text-slate-500 mt-0.5 ltr-nums" dir="ltr">
            {customer.phone || '—'}
          </div>
        </div>

        <div className="text-left shrink-0">
          <div
            className={
              'font-bold text-base ' +
              (customer.balance > 0
                ? isOverLimit
                  ? 'text-rose-600'
                  : 'text-slate-900'
                : 'text-emerald-600')
            }
          >
            {formatCurrency(customer.balance)}
            <span className="text-xs font-normal text-slate-400 mx-1">{t('toman')}</span>
          </div>
          <span className={'inline-block mt-1 text-[11px] rounded-full px-2 py-0.5 ' + visuals.badgeClass}>
            {t(visuals.labelKey)}
          </span>
        </div>
      </button>

      <button
        type="button"
        onClick={handleDeleteClick}
        aria-label={t('deleteCustomer')}
        className="absolute top-1/2 -translate-y-1/2 left-2 rtl:left-2 ltr:right-2 ltr:left-auto w-9 h-9 flex items-center justify-center rounded-full text-slate-400 hover:text-rose-600 hover:bg-rose-50 active:bg-rose-100"
      >
        <TrashIcon />
      </button>
    </li>
  );
}

// =======================================================================
// ADD CUSTOMER VIEW
// =======================================================================
function AddCustomerView({ t, onSubmit, onCancel }) {
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [initialDebtDisplay, setInitialDebtDisplay] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const nameInputRef = useRef(null);

  useEffect(() => {
    nameInputRef.current?.focus();
  }, []);

  const handleInitialDebtChange = (e) => {
    const raw = normalizeDigits(e.target.value);
    const numeric = parseCurrencyInput(raw);
    if (raw.trim() === '') {
      setInitialDebtDisplay('');
    } else {
      setInitialDebtDisplay(formatCurrency(numeric));
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    await onSubmit({
      full_name: fullName,
      phone: normalizeDigits(phone),
      initial_debt: initialDebtDisplay,
    });
    setSubmitting(false);
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 flex flex-col gap-4"
    >
      <div>
        <label className="block text-sm font-medium text-slate-700 mb-1.5">{t('fullName')}</label>
        <input
          ref={nameInputRef}
          type="text"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          placeholder={t('fullNamePlaceholder')}
          className="w-full h-14 rounded-xl border border-slate-200 px-4 text-base focus:outline-none focus:ring-2 focus:ring-teal-500"
          autoComplete="off"
        />
      </div>

      <div>
        <label className="block text-sm font-medium text-slate-700 mb-1.5">
          {t('phoneNumber')} <span className="text-slate-400 font-normal">{t('optional')}</span>
        </label>
        <input
          type="tel"
          inputMode="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder={t('phonePlaceholder')}
          dir="ltr"
          className="w-full h-14 rounded-xl border border-slate-200 px-4 text-base text-left focus:outline-none focus:ring-2 focus:ring-teal-500"
          autoComplete="off"
        />
        <p className="text-xs text-slate-400 mt-1.5">{t('phoneOptionalHint')}</p>
      </div>

      <div>
        <label className="block text-sm font-medium text-slate-700 mb-1.5">
          {t('initialDebt')} <span className="text-slate-400 font-normal">{t('optional')}</span>
        </label>
        <div className="relative">
          <input
            type="text"
            inputMode="numeric"
            value={initialDebtDisplay}
            onChange={handleInitialDebtChange}
            placeholder="۰"
            dir="ltr"
            className="w-full h-14 rounded-xl border border-slate-200 px-4 pl-16 text-base text-left focus:outline-none focus:ring-2 focus:ring-teal-500"
          />
          <span className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 text-sm">{t('toman')}</span>
        </div>
        <p className="text-xs text-slate-400 mt-1.5">{t('initialDebtHint')}</p>
      </div>

      <div className="flex gap-2 mt-2">
        <button
          type="button"
          onClick={onCancel}
          className="flex-1 h-14 rounded-xl border border-slate-200 text-slate-600 font-medium hover:bg-slate-50"
        >
          {t('cancel')}
        </button>
        <button
          type="submit"
          disabled={submitting}
          className="flex-[2] h-14 rounded-xl bg-teal-700 hover:bg-teal-800 active:bg-teal-900 text-white font-semibold disabled:opacity-60"
        >
          {submitting ? t('saving') : t('saveCustomer')}
        </button>
      </div>
    </form>
  );
}

// =======================================================================
// CUSTOMER DETAIL VIEW
// =======================================================================
function CustomerDetailView({ t, language, calendar, formatDate, customer, transactionsList, onAddDebt, onAddPayment, onIssueCorrection }) {
  const visuals = getStatusVisuals(customer.colorStatus);
  const isOverLimit = customer.credit_limit > 0 && customer.balance > customer.credit_limit;

  return (
    <div className="flex flex-col gap-4">
      {/* Balance summary card */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
        <div className="flex items-center justify-between">
          <span className="text-sm text-slate-500">{t('currentBalance')}</span>
          <span className={'text-xs rounded-full px-2.5 py-1 ' + visuals.badgeClass}>{t(visuals.labelKey)}</span>
        </div>
        <div
          className={
            'text-3xl font-extrabold mt-2 ' +
            (customer.balance > 0 ? (isOverLimit ? 'text-rose-600' : 'text-slate-900') : 'text-emerald-600')
          }
        >
          {formatCurrency(customer.balance)} <span className="text-base font-medium text-slate-400">{t('toman')}</span>
        </div>

        {customer.oldestUnpaidDebtDate && (
          <p className="text-sm text-slate-500 mt-2">
            {t('oldestUnpaidDebt')}: {formatDate(customer.oldestUnpaidDebtDate)} (
            {daysAgoLabel(customer.oldestUnpaidDebtDate, t)})
          </p>
        )}

        {customer.credit_limit > 0 && (
          <p className="text-sm text-slate-400 mt-1">
            {t('creditLimitLabel')}: {formatCurrency(customer.credit_limit)} {t('toman')}
          </p>
        )}

        {isOverLimit && <p className="text-sm text-rose-600 font-medium mt-1">{t('overLimitWarning')}</p>}

        <div className="text-sm text-slate-400 mt-3 ltr-nums" dir="ltr">
          {customer.phone || '—'}
        </div>
      </div>

      {/* Action buttons */}
      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={onAddDebt}
          className="h-16 rounded-2xl bg-rose-600 hover:bg-rose-700 active:bg-rose-800 text-white font-bold text-base shadow-sm"
        >
          {t('addNewDebt')}
        </button>
        <button
          type="button"
          onClick={onAddPayment}
          disabled={customer.balance <= 0}
          className="h-16 rounded-2xl bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white font-bold text-base shadow-sm disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {t('addPayment')}
        </button>
      </div>

      {/* Transaction history */}
      <div>
        <h2 className="text-sm font-semibold text-slate-600 mb-2 px-1">{t('transactionHistory')}</h2>

        {transactionsList.length === 0 && (
          <div className="text-center text-slate-400 py-10 bg-white rounded-2xl border border-slate-200">
            {t('noTransactionsYet')}
          </div>
        )}

        <ul className="flex flex-col gap-2">
          {transactionsList.map((tr) => (
            <TransactionRow key={tr.id} t={t} formatDate={formatDate} transaction={tr} onIssueCorrection={onIssueCorrection} />
          ))}
        </ul>
      </div>
    </div>
  );
}

function TransactionRow({ t, formatDate, transaction, onIssueCorrection }) {
  const [confirming, setConfirming] = useState(false);
  const [working, setWorking] = useState(false);

  const isDebt = transaction.type === 'debt';
  const amountColor = isDebt ? 'text-rose-600' : 'text-emerald-600';
  const sign = isDebt ? '+' : '−';

  const handleConfirmCorrection = async () => {
    setWorking(true);
    await onIssueCorrection(transaction);
    setWorking(false);
    setConfirming(false);
  };

  return (
    <li className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={'font-bold text-base ' + amountColor}>
              {sign} {formatCurrency(transaction.amount)} {t('toman')}
            </span>
            {transaction.is_correction && (
              <span className="text-[11px] bg-sky-50 text-sky-700 border border-sky-200 rounded-full px-2 py-0.5">
                {t('correctionBadge')}
              </span>
            )}
            {transaction._pendingSync && (
              <span className="text-[11px] bg-slate-100 text-slate-500 rounded-full px-2 py-0.5">
                {t('pendingSync')}
              </span>
            )}
          </div>
          {transaction.description && (
            <p className="text-sm text-slate-500 mt-1 break-words">{transaction.description}</p>
          )}
          <p className="text-xs text-slate-400 mt-1">
            {formatDate(transaction.date)} · {daysAgoLabel(transaction.date, t)}
          </p>
        </div>

        {!confirming ? (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            className="text-xs text-slate-400 hover:text-slate-700 border border-slate-200 rounded-lg px-2.5 py-1.5 shrink-0"
          >
            {t('issueCorrection')}
          </button>
        ) : null}
      </div>

      {confirming && (
        <div className="mt-3 pt-3 border-t border-slate-100">
          <p className="text-sm text-slate-600 mb-2">{t('issueCorrectionConfirmText')}</p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setConfirming(false)}
              disabled={working}
              className="flex-1 h-11 rounded-xl border border-slate-200 text-slate-600 text-sm font-medium hover:bg-slate-50 disabled:opacity-60"
            >
              {t('cancel')}
            </button>
            <button
              type="button"
              onClick={handleConfirmCorrection}
              disabled={working}
              className="flex-1 h-11 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold disabled:opacity-60"
            >
              {working ? t('recordingInProgress') : t('confirmCorrection')}
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

// =======================================================================
// DATE PICKER — unified Jalali/Gregorian calendar popover.
// Replaces the native <input type="date"> so the calendar UI always
// matches the app's selected date system (Settings > General > Date
// Format), instead of silently falling back to the browser's native
// Gregorian picker whenever Jalali is selected.
// =======================================================================
function DatePicker({ t, calendar, language, value, onChange, maxIso }) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);

  const initialView = useMemo(() => {
    const baseIso = value || TODAY_ISO();
    if (calendar === 'jalali') {
      const j = dateToJalali(baseIso);
      return { y: j.jy, m: j.jm };
    }
    const d = new Date(baseIso + 'T00:00:00');
    return { y: d.getFullYear(), m: d.getMonth() + 1 };
  }, [value, calendar]);

  const [viewYear, setViewYear] = useState(initialView.y);
  const [viewMonth, setViewMonth] = useState(initialView.m);

  // Re-sync the visible month/year whenever the popover (re)opens or
  // the calendar system changes, so it always starts on the relevant
  // month rather than wherever the user last scrolled.
  useEffect(() => {
    if (open) {
      setViewYear(initialView.y);
      setViewMonth(initialView.m);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, calendar]);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  const monthNames =
    calendar === 'jalali'
      ? language === 'en' ? JALALI_MONTH_NAMES_EN : JALALI_MONTH_NAMES_FA
      : language === 'en' ? GREGORIAN_MONTH_NAMES_EN : GREGORIAN_MONTH_NAMES_FA;

  const weekdayNames = language === 'en' ? WEEKDAY_NAMES_EN : WEEKDAY_NAMES_FA;
  // Iranian week starts Saturday; weekdayNames is Sunday-first (index
  // 0 = Sunday, matching JS Date.getDay()). For the Jalali calendar we
  // rotate the LABEL ROW only, to display Sat..Fri — the underlying
  // day-grid math (leadingPad) already accounts for this separately.
  const orderedWeekdayNames =
    calendar === 'jalali'
      ? [...weekdayNames.slice(6), ...weekdayNames.slice(0, 6)]
      : weekdayNames;

  const maxDate = maxIso ? new Date(maxIso + 'T00:00:00') : null;

  const dayCells = useMemo(() => {
    const cells = [];
    const todayIso = TODAY_ISO();

    if (calendar === 'jalali') {
      const monthLen = jalaliMonthLength(viewYear, viewMonth);
      const firstIso = jalaliToIsoString(viewYear, viewMonth, 1);
      const firstWeekday = new Date(firstIso + 'T00:00:00').getDay(); // 0=Sun..6=Sat
      const leadingPad = (firstWeekday + 1) % 7; // shift to Saturday-start
      for (let i = 0; i < leadingPad; i++) cells.push({ isPad: true, key: `pad-${i}` });

      for (let d = 1; d <= monthLen; d++) {
        const iso = jalaliToIsoString(viewYear, viewMonth, d);
        const cellDate = new Date(iso + 'T00:00:00');
        cells.push({
          key: iso,
          iso,
          label: language === 'en' ? String(d) : d.toLocaleString('fa-IR'),
          isToday: iso === todayIso,
          isSelected: iso === value,
          isDisabled: maxDate ? cellDate > maxDate : false,
          isPad: false,
        });
      }
    } else {
      const firstOfMonth = new Date(viewYear, viewMonth - 1, 1);
      const monthLen = new Date(viewYear, viewMonth, 0).getDate();
      const leadingPad = firstOfMonth.getDay(); // 0=Sun..6=Sat, Gregorian display starts Sunday
      for (let i = 0; i < leadingPad; i++) cells.push({ isPad: true, key: `pad-${i}` });

      for (let d = 1; d <= monthLen; d++) {
        const cellDate = new Date(viewYear, viewMonth - 1, d);
        const pad2 = (n) => String(n).padStart(2, '0');
        const iso = `${viewYear}-${pad2(viewMonth)}-${pad2(d)}`;
        cells.push({
          key: iso,
          iso,
          label: language === 'en' ? String(d) : d.toLocaleString('fa-IR'),
          isToday: iso === todayIso,
          isSelected: iso === value,
          isDisabled: maxDate ? cellDate > maxDate : false,
          isPad: false,
        });
      }
    }
    return cells;
  }, [calendar, viewYear, viewMonth, value, language, maxDate]);

  const goToPrevMonth = () => {
    if (viewMonth === 1) {
      setViewMonth(12);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goToNextMonth = () => {
    if (viewMonth === 12) {
      setViewMonth(1);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const goToToday = () => {
    const todayIso = TODAY_ISO();
    onChange(todayIso);
    if (calendar === 'jalali') {
      const j = dateToJalali(todayIso);
      setViewYear(j.jy);
      setViewMonth(j.jm);
    } else {
      const d = new Date(todayIso + 'T00:00:00');
      setViewYear(d.getFullYear());
      setViewMonth(d.getMonth() + 1);
    }
  };

  const handleDayClick = (cell) => {
    if (cell.isPad || cell.isDisabled) return;
    onChange(cell.iso);
    setOpen(false);
  };

  const displayLabel = value ? formatDisplayDate(value, language, calendar) : t('selectDate');

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full h-14 rounded-xl border border-slate-200 px-4 text-base focus:outline-none focus:ring-2 focus:ring-teal-500 flex items-center justify-between bg-white"
      >
        <span>{displayLabel}</span>
        <CalendarIcon />
      </button>

      {open && (
        <div className="absolute z-50 mt-2 w-full min-w-[280px] bg-white rounded-2xl border border-teal-100 shadow-xl p-3 rtl:right-0 ltr:left-0">
          <div className="flex items-center justify-between mb-2 px-1">
            <button
              type="button"
              onClick={goToPrevMonth}
              aria-label="prev month"
              className="w-9 h-9 flex items-center justify-center rounded-full hover:bg-teal-50 text-teal-700"
            >
              <ChevronIcon direction={language === 'fa' ? 'next' : 'prev'} />
            </button>

            <span className="font-bold text-sm text-teal-900">
              {monthNames[viewMonth - 1]} {language === 'en' ? viewYear : viewYear.toLocaleString('fa-IR')}
            </span>

            <button
              type="button"
              onClick={goToNextMonth}
              aria-label="next month"
              className="w-9 h-9 flex items-center justify-center rounded-full hover:bg-teal-50 text-teal-700"
            >
              <ChevronIcon direction={language === 'fa' ? 'prev' : 'next'} />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1 mb-1">
            {orderedWeekdayNames.map((w, i) => (
              <div key={i} className="text-center text-[11px] font-semibold text-slate-400 py-1">
                {w}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1">
            {dayCells.map((cell) =>
              cell.isPad ? (
                <div key={cell.key} />
              ) : (
                <button
                  key={cell.key}
                  type="button"
                  disabled={cell.isDisabled}
                  onClick={() => handleDayClick(cell)}
                  className={
                    'h-9 rounded-xl text-sm flex items-center justify-center transition-colors ' +
                    (cell.isSelected
                      ? 'bg-teal-700 text-white font-bold'
                      : cell.isToday
                      ? 'bg-teal-50 text-teal-700 font-semibold border border-teal-300'
                      : cell.isDisabled
                      ? 'text-slate-300 cursor-not-allowed'
                      : 'text-slate-700 hover:bg-teal-50')
                  }
                >
                  {cell.label}
                </button>
              )
            )}
          </div>

          <div className="flex justify-center mt-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={goToToday}
              className="text-xs font-semibold text-teal-700 hover:text-teal-900 px-3 py-1.5 rounded-full hover:bg-teal-50"
            >
              {t('todayButton')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// =======================================================================
// ADD TRANSACTION MODAL (debt or payment)
// =======================================================================
function AddTransactionModal({ t, language, calendar, type, customer, onClose, onSubmit }) {
  const isDebt = type === 'debt';
  const [amountDisplay, setAmountDisplay] = useState('');
  const [description, setDescription] = useState('');
  const [date, setDate] = useState(TODAY_ISO());
  const [submitting, setSubmitting] = useState(false);
  const [validationError, setValidationError] = useState('');
  const amountInputRef = useRef(null);

  useEffect(() => {
    amountInputRef.current?.focus();
  }, []);

  const handleAmountChange = (e) => {
    const raw = normalizeDigits(e.target.value);
    const numeric = parseCurrencyInput(raw);
    if (raw.trim() === '') {
      setAmountDisplay('');
    } else {
      setAmountDisplay(formatCurrency(numeric));
    }
    setValidationError('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;

    const numericAmount = parseCurrencyInput(amountDisplay);
    if (!numericAmount || numericAmount <= 0) {
      setValidationError(t('amountMustBePositive'));
      return;
    }
    if (!isDebt && numericAmount > customer.balance) {
      setValidationError(`${t('paymentExceedsBalance')} (${formatCurrency(customer.balance)} ${t('toman')})`);
      return;
    }

    setSubmitting(true);
    const result = await onSubmit({
      amount: amountDisplay,
      type,
      description,
      date,
      is_correction: false,
    });
    setSubmitting(false);

    if (!result.ok) {
      setValidationError(t('transactionFailed'));
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center bg-black/40 px-0 sm:px-4">
      <div className="bg-white w-full sm:max-w-md sm:rounded-3xl rounded-t-3xl shadow-xl p-5 pb-7 max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-bold">
            {isDebt ? t('addDebtTitle') : t('addPaymentTitle')} — {customer.full_name}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('close')}
            className="w-9 h-9 flex items-center justify-center rounded-full hover:bg-slate-100 text-xl text-slate-500"
          >
            ×
          </button>
        </div>

        {!isDebt && (
          <p className="text-sm text-slate-500 mb-4 bg-slate-50 rounded-xl px-3 py-2">
            {t('customerCurrentDebt')} <strong>{formatCurrency(customer.balance)} {t('toman')}</strong>
          </p>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">{t('amount')}</label>
            <div className="relative">
              <input
                ref={amountInputRef}
                type="text"
                inputMode="numeric"
                value={amountDisplay}
                onChange={handleAmountChange}
                placeholder="۰"
                dir="ltr"
                className="w-full h-16 rounded-xl border border-slate-200 px-4 pl-16 text-xl font-bold text-left focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
              <span className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 text-sm">{t('toman')}</span>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">{t('date')}</label>
            <DatePicker
              t={t}
              calendar={calendar}
              language={language}
              value={date}
              onChange={setDate}
              maxIso={TODAY_ISO()}
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">
              {t('description')} <span className="text-slate-400 font-normal">{t('optional')}</span>
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={isDebt ? t('debtDescriptionPlaceholder') : t('paymentDescriptionPlaceholder')}
              className="w-full h-14 rounded-xl border border-slate-200 px-4 text-base focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>

          {validationError && (
            <div className="bg-rose-50 border border-rose-200 text-rose-700 text-sm rounded-xl px-3 py-2">
              {validationError}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className={
              'h-16 rounded-2xl text-white font-bold text-base shadow-sm disabled:opacity-60 ' +
              (isDebt ? 'bg-rose-600 hover:bg-rose-700' : 'bg-emerald-600 hover:bg-emerald-700')
            }
          >
            {submitting ? t('recordingInProgress') : isDebt ? t('recordDebt') : t('recordPayment')}
          </button>
        </form>
      </div>
    </div>
  );
}

// =======================================================================
// SETTINGS VIEW — split into General (no PIN) and Advanced (PIN-gated
// every time it's entered, per the security requirement).
// =======================================================================
function SettingsView({
  t,
  language,
  calendar,
  onChangeLanguage,
  onChangeCalendar,
  customers,
  onUpdateCreditLimit,
  onChangePin,
  showToast,
  requireOwner,
}) {
  const [advancedUnlocked, setAdvancedUnlocked] = useState(false);

  const handleEnterAdvanced = () => {
    requireOwner(() => setAdvancedUnlocked(true));
  };

  const handleExitAdvanced = () => {
    // Locking again is immediate and silent — re-entering always
    // re-prompts for the PIN, by design.
    setAdvancedUnlocked(false);
  };

  return (
    <div className="flex flex-col gap-4">
      <SettingsCard title={t('generalSettingsSection')}>
        <div className="flex flex-col gap-4">
          <LanguageSection t={t} language={language} onChangeLanguage={onChangeLanguage} />
          <DateSection t={t} calendar={calendar} onChangeCalendar={onChangeCalendar} />
        </div>
      </SettingsCard>

      {!advancedUnlocked ? (
        <button
          type="button"
          onClick={handleEnterAdvanced}
          className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 flex items-center justify-between text-right rtl:text-right ltr:text-left hover:bg-slate-50"
        >
          <div>
            <h2 className="text-sm font-semibold text-slate-700">{t('advancedSettingsSection')}</h2>
            <p className="text-xs text-slate-400 mt-1">{t('advancedSettingsLocked')}</p>
          </div>
          <LockIcon />
        </button>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-sm font-bold text-teal-800">{t('advancedSettingsSection')}</h2>
            <button
              type="button"
              onClick={handleExitAdvanced}
              className="text-xs font-medium text-slate-500 hover:text-slate-700 underline"
            >
              {t('exitAdvancedSettings')}
            </button>
          </div>
          <PinSection t={t} onChangePin={onChangePin} showToast={showToast} />
          <CreditLimitManagerSection t={t} customers={customers} onUpdateCreditLimit={onUpdateCreditLimit} />
        </div>
      )}
    </div>
  );
}

function LockIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0 text-slate-400">
      <rect x="5" y="11" width="14" height="9" rx="2" stroke="currentColor" strokeWidth="1.7" />
      <path d="M8 11V7a4 4 0 018 0v4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

function SettingsCard({ title, children }) {
  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4">
      <h2 className="text-sm font-semibold text-slate-600 mb-3">{title}</h2>
      {children}
    </div>
  );
}

function LanguageSection({ t, language, onChangeLanguage }) {
  return (
    <div>
      <h3 className="text-xs font-semibold text-slate-500 mb-2">{t('languageSection')}</h3>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => onChangeLanguage('fa')}
          className={
            'h-14 rounded-xl font-semibold text-base border-2 transition-colors ' +
            (language === 'fa'
              ? 'bg-teal-700 text-white border-teal-700'
              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50')
          }
        >
          {t('languagePersian')}
        </button>
        <button
          type="button"
          onClick={() => onChangeLanguage('en')}
          className={
            'h-14 rounded-xl font-semibold text-base border-2 transition-colors ' +
            (language === 'en'
              ? 'bg-teal-700 text-white border-teal-700'
              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50')
          }
        >
          {t('languageEnglish')}
        </button>
      </div>
    </div>
  );
}

function DateSection({ t, calendar, onChangeCalendar }) {
  return (
    <div>
      <h3 className="text-xs font-semibold text-slate-500 mb-2">{t('dateSection')}</h3>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => onChangeCalendar('jalali')}
          className={
            'h-14 rounded-xl font-semibold text-base border-2 transition-colors ' +
            (calendar === 'jalali'
              ? 'bg-teal-700 text-white border-teal-700'
              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50')
          }
        >
          {t('dateJalali')}
        </button>
        <button
          type="button"
          onClick={() => onChangeCalendar('gregorian')}
          className={
            'h-14 rounded-xl font-semibold text-base border-2 transition-colors ' +
            (calendar === 'gregorian'
              ? 'bg-teal-700 text-white border-teal-700'
              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50')
          }
        >
          {t('dateGregorian')}
        </button>
      </div>
    </div>
  );
}

function PinSection({ t, onChangePin, showToast }) {
  const [open, setOpen] = useState(false);
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const resetForm = () => {
    setCurrentPin('');
    setNewPin('');
    setConfirmPin('');
    setError('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    const normalizedCurrent = normalizePinInput(currentPin);
    const normalizedNew = normalizePinInput(newPin);
    const normalizedConfirm = normalizePinInput(confirmPin);

    const currentIsValid = await verifyPin(normalizedCurrent);
    if (!currentIsValid) {
      setError(t('currentPinWrong'));
      return;
    }
    if (normalizedNew.length !== 4) {
      setError(t('pinMustBe4Digits'));
      return;
    }
    if (normalizedNew !== normalizedConfirm) {
      setError(t('pinMismatch'));
      return;
    }

    setSubmitting(true);
    const result = await onChangePin(normalizedNew);
    setSubmitting(false);

    if (result.ok) {
      resetForm();
      setOpen(false);
    }
  };

  return (
    <SettingsCard title={t('pinSection')}>
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="h-12 px-4 rounded-xl border border-slate-200 text-slate-700 font-medium hover:bg-slate-50 w-full text-sm"
        >
          {t('changePin')}
        </button>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">{t('currentPin')}</label>
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={currentPin}
              onChange={(e) => setCurrentPin(normalizeDigits(e.target.value).replace(/\D/g, '').slice(0, 4))}
              dir="ltr"
              className="w-full h-12 rounded-xl border border-slate-200 px-4 text-center text-lg tracking-widest focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">{t('newPin')}</label>
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={newPin}
              onChange={(e) => setNewPin(normalizeDigits(e.target.value).replace(/\D/g, '').slice(0, 4))}
              dir="ltr"
              className="w-full h-12 rounded-xl border border-slate-200 px-4 text-center text-lg tracking-widest focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">{t('confirmNewPin')}</label>
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={confirmPin}
              onChange={(e) => setConfirmPin(normalizeDigits(e.target.value).replace(/\D/g, '').slice(0, 4))}
              dir="ltr"
              className="w-full h-12 rounded-xl border border-slate-200 px-4 text-center text-lg tracking-widest focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>

          {error && (
            <div className="bg-rose-50 border border-rose-200 text-rose-700 text-sm rounded-xl px-3 py-2">
              {error}
            </div>
          )}

          <div className="flex gap-2 mt-1">
            <button
              type="button"
              onClick={() => {
                resetForm();
                setOpen(false);
              }}
              className="flex-1 h-12 rounded-xl border border-slate-200 text-slate-600 text-sm font-medium hover:bg-slate-50"
            >
              {t('cancel')}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 h-12 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold disabled:opacity-60"
            >
              {submitting ? t('saving') : t('save')}
            </button>
          </div>
        </form>
      )}
    </SettingsCard>
  );
}

function CreditLimitManagerSection({ t, customers, onUpdateCreditLimit }) {
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [newLimitDisplay, setNewLimitDisplay] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const matches = useMemo(() => {
    const term = normalizeDigits(query.trim());
    if (!term) return [];
    return customers
      .filter((c) => customerMatchesSearch(c, term))
      .slice(0, 8);
  }, [customers, query]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedId) || null,
    [customers, selectedId]
  );

  const handleSelect = (customer) => {
    setSelectedId(customer.id);
    setQuery('');
    setNewLimitDisplay(customer.credit_limit > 0 ? formatCurrency(customer.credit_limit) : '');
  };

  const handleNewLimitChange = (e) => {
    const raw = normalizeDigits(e.target.value);
    const numeric = parseCurrencyInput(raw);
    if (raw.trim() === '') {
      setNewLimitDisplay('');
    } else {
      setNewLimitDisplay(formatCurrency(numeric));
    }
  };

  const handleUpdate = async () => {
    if (!selectedCustomer) return;
    const numericLimit = parseCurrencyInput(newLimitDisplay) || 0;
    if (numericLimit < 0) return;

    setSubmitting(true);
    const result = await onUpdateCreditLimit(selectedCustomer.id, numericLimit);
    setSubmitting(false);

    if (result.ok) {
      setSelectedId(null);
      setNewLimitDisplay('');
    }
  };

  return (
    <SettingsCard title={t('creditLimitSection')}>
      {!selectedCustomer ? (
        <>
          <div className="relative mb-2">
            <span className="absolute inset-y-0 right-4 rtl:right-4 ltr:right-auto ltr:left-4 flex items-center text-slate-400">
              <SearchIcon />
            </span>
            <input
              type="text"
              inputMode="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('creditLimitSearchPlaceholder')}
              className="w-full h-12 rounded-xl border border-slate-200 bg-white pr-11 rtl:pr-11 rtl:pl-3 ltr:pl-11 ltr:pr-3 text-sm placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>

          {query.trim() && matches.length === 0 && (
            <p className="text-sm text-slate-400 py-2">{t('noResults')}</p>
          )}

          {matches.length > 0 && (
            <ul className="flex flex-col gap-1.5 max-h-64 overflow-y-auto">
              {matches.map((customer) => (
                <li key={customer.id}>
                  <button
                    type="button"
                    onClick={() => handleSelect(customer)}
                    className="w-full text-right rtl:text-right ltr:text-left bg-slate-50 hover:bg-slate-100 rounded-xl px-3 py-2.5 flex items-center justify-between gap-2"
                  >
                    <span className="font-medium text-sm truncate">{customer.full_name}</span>
                    <span className="text-xs text-slate-400 ltr-nums shrink-0" dir="ltr">
                      {customer.phone || '—'}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {!query.trim() && <p className="text-sm text-slate-400">{t('selectCustomerHint')}</p>}
        </>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="bg-slate-50 rounded-xl px-3 py-2.5">
            <p className="font-semibold text-sm">{selectedCustomer.full_name}</p>
            <p className="text-xs text-slate-400 ltr-nums mt-0.5" dir="ltr">
              {selectedCustomer.phone || '—'}
            </p>
          </div>

          <p className="text-sm text-slate-500">
            {t('currentCreditLimit')}: <strong>{formatCurrency(selectedCustomer.credit_limit)} {t('toman')}</strong>
          </p>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">{t('newCreditLimit')}</label>
            <div className="relative">
              <input
                type="text"
                inputMode="numeric"
                value={newLimitDisplay}
                onChange={handleNewLimitChange}
                placeholder="۰"
                dir="ltr"
                className="w-full h-12 rounded-xl border border-slate-200 px-4 pl-14 text-base text-left focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
              <span className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 text-sm">{t('toman')}</span>
            </div>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setSelectedId(null);
                setNewLimitDisplay('');
              }}
              className="flex-1 h-12 rounded-xl border border-slate-200 text-slate-600 text-sm font-medium hover:bg-slate-50"
            >
              {t('cancel')}
            </button>
            <button
              type="button"
              onClick={handleUpdate}
              disabled={submitting}
              className="flex-[2] h-12 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold disabled:opacity-60"
            >
              {submitting ? t('saving') : t('updateCreditLimit')}
            </button>
          </div>
        </div>
      )}
    </SettingsCard>
  );
}
