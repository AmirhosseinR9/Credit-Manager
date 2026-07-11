// =====================================================================
// i18n.js — Translation dictionary and small helpers for the
// Persian (fa, RTL) / English (en, LTR) language toggle.
// Every UI string in the app should come from this dictionary, looked
// up via the t(key) function returned by useTranslation().
// =====================================================================

export const LANGUAGE_STORAGE_KEY = 'shop_credit_manager_language_v1';
export const CALENDAR_STORAGE_KEY = 'shop_credit_manager_calendar_v1';

export const DEFAULT_LANGUAGE = 'fa';
export const DEFAULT_CALENDAR = 'jalali'; // 'jalali' | 'gregorian'

const dictionary = {
  // ---- App shell ----
  appTitle: { fa: 'مدیریت حساب مشتریان', en: 'Shop Credit Manager' },
  home: { fa: 'صفحه اصلی', en: 'Home' },
  settings: { fa: 'تنظیمات', en: 'Settings' },
  back: { fa: 'بازگشت', en: 'Back' },
  close: { fa: 'بستن', en: 'Close' },
  cancel: { fa: 'انصراف', en: 'Cancel' },
  confirm: { fa: 'تأیید', en: 'Confirm' },
  save: { fa: 'ذخیره', en: 'Save' },
  saving: { fa: 'در حال ذخیره...', en: 'Saving...' },
  online: { fa: 'آنلاین', en: 'Online' },
  offline: { fa: 'آفلاین', en: 'Offline' },
  offlineBanner: {
    fa: 'حالت آفلاین — اطلاعات پس از اتصال به اینترنت همگام‌سازی می‌شود',
    en: 'Offline mode — data will sync once you reconnect',
  },
  pendingSync: { fa: 'در انتظار همگام‌سازی', en: 'Pending sync' },
  pendingCountSuffix: { fa: 'در انتظار', en: 'pending' },
  syncedCountSuffix: { fa: 'مورد همگام‌سازی شد.', en: 'item(s) synced.' },
  nothingToSync: { fa: 'چیزی برای همگام‌سازی وجود ندارد.', en: 'Nothing to sync.' },
  syncSomeFailed: {
    fa: 'همگام‌سازی برخی موارد ناموفق بود. دوباره تلاش می‌کنیم.',
    en: 'Some items failed to sync. We will try again.',
  },
  noInternet: { fa: 'اتصال اینترنت برقرار نیست.', en: 'No internet connection.' },

  // ---- Hamburger menu ----
  menu: { fa: 'منو', en: 'Menu' },
  menuOwnerHint: { fa: 'برخی گزینه‌ها نیاز به رمز مالک دارند.', en: 'Some options require the owner PIN.' },

  // ---- Loading / errors ----
  loadingData: { fa: 'در حال بارگذاری اطلاعات...', en: 'Loading data...' },
  loadError: {
    fa: 'ارتباط با سرور برقرار نشد. اطلاعات ذخیره‌شده قبلی نمایش داده می‌شود.',
    en: 'Could not reach the server. Showing previously saved data.',
  },
  genericServerError: { fa: 'خطا در ارتباط با سرور. لطفاً دوباره تلاش کنید.', en: 'Server error. Please try again.' },

  // ---- Customer list ----
  searchPlaceholder: { fa: 'جستجو بر اساس نام یا شماره تماس...', en: 'Search by name or phone number...' },
  noCustomersFound: { fa: 'هیچ مشتری‌ای یافت نشد.', en: 'No customers found.' },
  addFirstCustomerHint: { fa: 'برای شروع، یک مشتری جدید اضافه کنید.', en: 'Add your first customer to get started.' },
  newCustomer: { fa: 'مشتری جدید', en: 'New Customer' },
  toman: { fa: 'تومان', en: 'Toman' },
  settled: { fa: 'تسویه شده', en: 'Settled' },
  noDelay: { fa: 'بدون تأخیر', en: 'On Time' },
  mediumDelay: { fa: 'تأخیر متوسط', en: 'Medium Delay' },
  longDelay: { fa: 'تأخیر طولانی', en: 'Long Delay' },
  deleteCustomer: { fa: 'حذف مشتری', en: 'Delete Customer' },
  deleteCustomerConfirm: {
    fa: 'آیا از حذف کامل این مشتری و تمام تراکنش‌های او مطمئن هستید؟ این عملیات قابل بازگشت نیست.',
    en: 'Are you sure you want to permanently delete this customer and all their transactions? This cannot be undone.',
  },
  customerDeleted: { fa: 'مشتری با موفقیت حذف شد.', en: 'Customer deleted successfully.' },
  deleteFailed: { fa: 'حذف مشتری ناموفق بود. لطفاً دوباره تلاش کنید.', en: 'Failed to delete customer. Please try again.' },
  deleteRequiresOnline: {
    fa: 'برای حذف مشتری باید به اینترنت متصل باشید.',
    en: 'You must be online to delete a customer.',
  },

  // ---- Add customer ----
  addNewCustomer: { fa: 'افزودن مشتری جدید', en: 'Add New Customer' },
  fullName: { fa: 'نام و نام خانوادگی', en: 'Full Name' },
  fullNamePlaceholder: { fa: 'مثلاً: علی رضایی', en: 'e.g. John Smith' },
  phoneNumber: { fa: 'شماره تماس', en: 'Phone Number' },
  phonePlaceholder: { fa: 'مثلاً: 09123456789', en: 'e.g. 09123456789' },
  initialDebt: { fa: 'بدهی اولیه', en: 'Initial Debt' },
  optional: { fa: '(اختیاری)', en: '(optional)' },
  initialDebtHint: {
    fa: 'اگر این مشتری از قبل بدهی دارد، مبلغ آن را اینجا وارد کنید تا به‌صورت خودکار ثبت شود.',
    en: 'If this customer already owes money, enter it here to record it automatically.',
  },
  initialDebtLabel: { fa: 'بدهی اولیه', en: 'Initial Debt' },
  saveCustomer: { fa: 'ذخیره مشتری', en: 'Save Customer' },
  pleaseEnterName: { fa: 'لطفاً نام مشتری را وارد کنید.', en: 'Please enter the customer name.' },
  pleaseEnterPhone: { fa: 'لطفاً شماره تماس مشتری را وارد کنید.', en: 'Please enter the customer phone number.' },
  negativeNotAllowed: { fa: 'مقدار نمی‌تواند عددی منفی باشد.', en: 'This value cannot be negative.' },
  customerCreated: { fa: 'مشتری جدید با موفقیت ثبت شد.', en: 'New customer created successfully.' },
  offlineCustomerQueued: {
    fa: 'اتصال اینترنت برقرار نیست. مشتری ذخیره شد و پس از اتصال، همگام‌سازی می‌شود.',
    en: 'No internet connection. Customer saved and will sync once reconnected.',
  },

  // ---- Customer detail ----
  customerNotFound: { fa: 'مشتری یافت نشد.', en: 'Customer not found.' },
  currentBalance: { fa: 'مانده حساب فعلی', en: 'Current Balance' },
  oldestUnpaidDebt: { fa: 'قدیمی‌ترین بدهی پرداخت‌نشده', en: 'Oldest unpaid debt' },
  creditLimitLabel: { fa: 'سقف اعتبار', en: 'Credit Limit' },
  overLimitWarning: {
    fa: '⚠ بدهی از سقف اعتبار تعیین‌شده عبور کرده است.',
    en: '⚠ Debt has exceeded the assigned credit limit.',
  },
  addNewDebt: { fa: '+ ثبت بدهی جدید', en: '+ Add New Debt' },
  addPayment: { fa: '+ ثبت پرداخت', en: '+ Add Payment' },
  transactionHistory: { fa: 'تاریخچه تراکنش‌ها', en: 'Transaction History' },
  noTransactionsYet: { fa: 'هنوز تراکنشی برای این مشتری ثبت نشده است.', en: 'No transactions recorded for this customer yet.' },
  correctionBadge: { fa: 'سند اصلاحی', en: 'Correction' },
  issueCorrection: { fa: 'ثبت سند اصلاحی', en: 'Issue Correction' },
  issueCorrectionConfirmText: {
    fa: 'با ثبت سند اصلاحی، یک تراکنش معکوس ثبت می‌شود تا این مورد را خنثی کند. این عملیات تراکنش اصلی را حذف نمی‌کند.',
    en: 'Issuing a correction records an offsetting transaction to cancel this one out. The original transaction is not deleted.',
  },
  confirmCorrection: { fa: 'تأیید سند اصلاحی', en: 'Confirm Correction' },
  correctionRecorded: { fa: 'سند اصلاحی با موفقیت ثبت شد.', en: 'Correction recorded successfully.' },
  correctionFailed: { fa: 'ثبت سند اصلاحی ناموفق بود. لطفاً دوباره تلاش کنید.', en: 'Failed to record correction. Please try again.' },
  correctionForTransactionOn: { fa: 'سند اصلاحی برای تراکنش مورخ', en: 'Correction for the transaction dated' },
  offlineCorrectionQueued: {
    fa: 'اتصال اینترنت برقرار نیست. سند اصلاحی ذخیره شد و پس از اتصال، همگام‌سازی می‌شود.',
    en: 'No internet connection. Correction saved and will sync once reconnected.',
  },
  correctionNotNeeded: {
    fa: 'این تراکنش از قبل به‌طور کامل در مانده حساب جبران شده و نیازی به سند اصلاحی ندارد.',
    en: 'This transaction is already fully offset in the current balance; no correction is needed.',
  },
  partialCorrectionNote: {
    fa: '(فقط بخش باقی‌مانده این بدهی اصلاح شد تا مانده حساب منفی نشود.)',
    en: '(Only the remaining outstanding portion was corrected, to avoid a negative balance.)',
  },
  today: { fa: 'امروز', en: 'Today' },
  yesterday: { fa: 'دیروز', en: 'Yesterday' },
  daysAgo: { fa: 'روز پیش', en: 'days ago' },

  // ---- Add transaction modal ----
  addDebtTitle: { fa: 'ثبت بدهی جدید', en: 'Add New Debt' },
  addPaymentTitle: { fa: 'ثبت پرداخت', en: 'Add Payment' },
  amount: { fa: 'مبلغ', en: 'Amount' },
  date: { fa: 'تاریخ', en: 'Date' },
  description: { fa: 'توضیحات', en: 'Description' },
  debtDescriptionPlaceholder: { fa: 'مثلاً: خرید نسیه لوازم', en: 'e.g. Goods bought on credit' },
  paymentDescriptionPlaceholder: { fa: 'مثلاً: پرداخت نقدی', en: 'e.g. Cash payment' },
  customerCurrentDebt: { fa: 'بدهی فعلی این مشتری:', en: "This customer's current debt:" },
  recordDebt: { fa: 'ثبت بدهی', en: 'Record Debt' },
  recordPayment: { fa: 'ثبت پرداخت', en: 'Record Payment' },
  recordingInProgress: { fa: 'در حال ثبت...', en: 'Recording...' },
  amountMustBePositive: { fa: 'لطفاً مبلغی بزرگ‌تر از صفر وارد کنید.', en: 'Please enter an amount greater than zero.' },
  paymentExceedsBalance: {
    fa: 'مبلغ پرداخت نمی‌تواند بیشتر از بدهی فعلی باشد.',
    en: 'Payment amount cannot exceed the current debt.',
  },
  transactionFailed: { fa: 'ثبت تراکنش ناموفق بود. لطفاً دوباره تلاش کنید.', en: 'Failed to record transaction. Please try again.' },
  debtRecorded: { fa: 'بدهی جدید ثبت شد.', en: 'New debt recorded.' },
  paymentRecorded: { fa: 'پرداخت با موفقیت ثبت شد.', en: 'Payment recorded successfully.' },
  offlineTransactionQueued: {
    fa: 'اتصال اینترنت برقرار نیست. تراکنش ذخیره شد و پس از اتصال، همگام‌سازی می‌شود.',
    en: 'No internet connection. Transaction saved and will sync once reconnected.',
  },

  // ---- PIN ----
  ownerPinTitle: { fa: 'رمز مالک', en: 'Owner PIN' },
  ownerPinPrompt: { fa: 'برای ادامه، رمز ۴ رقمی مالک را وارد کنید', en: 'Enter the 4-digit owner PIN to continue' },
  wrongPin: { fa: 'رمز وارد شده اشتباه است.', en: 'Incorrect PIN.' },
  pinUnlocked: { fa: 'دسترسی مالک باز شد.', en: 'Owner access unlocked.' },

  // ---- Settings ----
  settingsTitle: { fa: 'تنظیمات', en: 'Settings' },
  languageSection: { fa: 'زبان برنامه', en: 'App Language' },
  languagePersian: { fa: 'فارسی', en: 'Persian' },
  languageEnglish: { fa: 'English', en: 'English' },
  dateSection: { fa: 'نوع تاریخ', en: 'Date Format' },
  dateJalali: { fa: 'شمسی', en: 'Jalali (Shamsi)' },
  dateGregorian: { fa: 'میلادی', en: 'Gregorian' },
  pinSection: { fa: 'رمز مالک', en: 'Owner PIN' },
  changePin: { fa: 'تغییر رمز مالک', en: 'Change Owner PIN' },
  currentPin: { fa: 'رمز فعلی', en: 'Current PIN' },
  newPin: { fa: 'رمز جدید (۴ رقم)', en: 'New PIN (4 digits)' },
  confirmNewPin: { fa: 'تکرار رمز جدید', en: 'Confirm New PIN' },
  pinMustBe4Digits: { fa: 'رمز باید دقیقاً ۴ رقم باشد.', en: 'PIN must be exactly 4 digits.' },
  pinMismatch: { fa: 'رمز جدید و تکرار آن یکسان نیستند.', en: 'New PIN and confirmation do not match.' },
  currentPinWrong: { fa: 'رمز فعلی اشتباه است.', en: 'Current PIN is incorrect.' },
  pinChanged: { fa: 'رمز مالک با موفقیت تغییر یافت.', en: 'Owner PIN changed successfully.' },
  creditLimitSection: { fa: 'مدیریت سقف اعتبار', en: 'Credit Limit Manager' },
  creditLimitSearchPlaceholder: { fa: 'جستجوی مشتری...', en: 'Search customer...' },
  selectCustomerHint: { fa: 'مشتری را برای ویرایش انتخاب کنید.', en: 'Select a customer to edit.' },
  currentCreditLimit: { fa: 'سقف اعتبار فعلی', en: 'Current Credit Limit' },
  newCreditLimit: { fa: 'سقف اعتبار جدید', en: 'New Credit Limit' },
  updateCreditLimit: { fa: 'به‌روزرسانی سقف اعتبار', en: 'Update Credit Limit' },
  creditLimitUpdated: { fa: 'سقف اعتبار با موفقیت به‌روزرسانی شد.', en: 'Credit limit updated successfully.' },
  creditLimitUpdateFailed: { fa: 'به‌روزرسانی سقف اعتبار ناموفق بود.', en: 'Failed to update credit limit.' },
  creditLimitRequiresOnline: {
    fa: 'برای تغییر سقف اعتبار باید به اینترنت متصل باشید.',
    en: 'You must be online to change the credit limit.',
  },
  pinChangeRequiresOnline: {
    fa: 'برای تغییر رمز مالک باید به اینترنت متصل باشید.',
    en: 'You must be online to change the owner PIN.',
  },
  noResults: { fa: 'نتیجه‌ای یافت نشد.', en: 'No results found.' },

  // ---- Sorting & filtering (home screen) ----
  sortLabel: { fa: 'مرتب‌سازی', en: 'Sort' },
  filterLabel: { fa: 'فیلتر وضعیت', en: 'Filter by status' },
  sortNewestDebt: { fa: 'جدیدترین نسیه‌ها', en: 'Newest Debts' },
  sortOldestDebt: { fa: 'قدیمی‌ترین نسیه‌ها', en: 'Oldest Debts' },
  sortHighestBalance: { fa: 'بیشترین بدهی', en: 'Highest Debt' },
  sortLowestBalance: { fa: 'کمترین بدهی', en: 'Lowest Debt' },
  filterAll: { fa: 'همه', en: 'All' },
  filterGreen: { fa: 'سبز', en: 'Green' },
  filterYellow: { fa: 'زرد', en: 'Yellow' },
  filterRed: { fa: 'قرمز', en: 'Red' },
  noCustomersMatchFilter: {
    fa: 'هیچ مشتری‌ای با این فیلتر مطابقت ندارد.',
    en: 'No customers match this filter.',
  },

  // ---- Optional phone number ----
  phoneOptionalHint: {
    fa: 'شماره تماس اختیاری است؛ اگر مشتری شماره ندارد، این فیلد را خالی بگذارید.',
    en: 'Phone number is optional; leave it blank if the customer has none.',
  },
  phoneAlreadyUsed: {
    fa: 'این شماره تماس قبلاً برای مشتری دیگری ثبت شده است.',
    en: 'This phone number is already registered to another customer.',
  },

  // ---- Custom date picker ----
  selectDate: { fa: 'انتخاب تاریخ', en: 'Select Date' },
  todayButton: { fa: 'امروز', en: 'Today' },
  doneButton: { fa: 'تأیید', en: 'Done' },

  // ---- Advanced settings split ----
  generalSettingsSection: { fa: 'تنظیمات عمومی', en: 'General Settings' },
  advancedSettingsSection: { fa: 'تنظیمات پیشرفته', en: 'Advanced Settings' },
  advancedSettingsLocked: {
    fa: 'این بخش حساس است و برای ورود به رمز ۴ رقمی مالک نیاز دارد.',
    en: 'This section is sensitive and requires the 4-digit owner PIN to enter.',
  },
  enterAdvancedSettings: { fa: 'ورود به تنظیمات پیشرفته', en: 'Enter Advanced Settings' },
  exitAdvancedSettings: { fa: 'خروج از تنظیمات پیشرفته', en: 'Exit Advanced Settings' },

  // ---- PIN lockout (brute-force protection) ----
  pinLockedTitle: { fa: 'قفل موقت', en: 'Temporarily Locked' },
  pinLockedMessage: {
    fa: 'به دلیل ورود اشتباه مکرر، لطفاً کمی صبر کنید.',
    en: 'Too many incorrect attempts. Please wait before trying again.',
  },
  pinAttemptsRemaining: { fa: 'تلاش باقی‌مانده', en: 'attempts remaining' },
  pinTryAgainIn: { fa: 'تلاش مجدد تا', en: 'Try again in' },
  seconds: { fa: 'ثانیه', en: 'seconds' },
};

/**
 * Returns the translated string for a given key and language.
 * Falls back to Persian, then to the raw key, if a translation
 * is missing — so the UI never shows "undefined".
 */
export function translate(key, language) {
  const entry = dictionary[key];
  if (!entry) return key;
  return entry[language] ?? entry.fa ?? key;
}

export function getStoredLanguage() {
  try {
    const stored = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    return stored === 'en' || stored === 'fa' ? stored : DEFAULT_LANGUAGE;
  } catch {
    return DEFAULT_LANGUAGE;
  }
}

export function setStoredLanguage(language) {
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch {
    // localStorage unavailable — ignore, language will reset on reload
  }
}

export function getStoredCalendar() {
  try {
    const stored = localStorage.getItem(CALENDAR_STORAGE_KEY);
    return stored === 'gregorian' || stored === 'jalali' ? stored : DEFAULT_CALENDAR;
  } catch {
    return DEFAULT_CALENDAR;
  }
}

export function setStoredCalendar(calendar) {
  try {
    localStorage.setItem(CALENDAR_STORAGE_KEY, calendar);
  } catch {
    // localStorage unavailable — ignore
  }
}
