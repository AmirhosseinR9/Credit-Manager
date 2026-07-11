import { supabase } from './supabaseClient';

// =====================================================================
// pin.js — Owner PIN security (hashed, Supabase-backed, offline-cached)
//
// SECURITY MODEL (read this before changing anything):
// - The PIN itself is never stored or transmitted in plain text. It is
//   hashed with SHA-256 (via the browser's built-in Web Crypto API —
//   no extra dependency needed) before being compared or saved.
// - The hash lives in Supabase (table: app_settings, single row) so
//   every device/browser used by the shop shares the same PIN.
// - The hash is ALSO cached in localStorage every time it's
//   successfully fetched, so PIN verification keeps working even with
//   no internet connection at all (the whole point of this app).
// - The "are we currently authorized" flag is NOT persisted anywhere
//   (no localStorage, no sessionStorage). It lives only in React
//   state in App.jsx. Reloading the page, closing the tab, or
//   restarting the app always resets it back to "locked" — this is a
//   deliberate security requirement, not an oversight.
//
// IMPORTANT CAVEAT (same as the rest of this app's PIN system): the
// Supabase RLS policy on app_settings allows the public anon key to
// read and write the PIN hash directly. This protects against casual
// snooping and staff bypassing the lock screen, but it is NOT a
// substitute for real authentication (Supabase Auth + per-user RLS).
// =====================================================================

const PIN_HASH_CACHE_KEY = 'shop_credit_manager_pin_hash_cache_v1';
const DEFAULT_PIN = '1234';
// SHA-256 of '1234' — matches the default seeded in schema_update.sql,
// used only as a last-resort fallback if Supabase has never been
// reached AND nothing is cached yet (e.g. very first offline launch).
const DEFAULT_PIN_HASH = '03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4';

export const MAX_PIN_ATTEMPTS = 3;
export const LOCKOUT_DURATION_MS = 60 * 1000; // 60 seconds

/**
 * Hashes a PIN string with SHA-256 using the browser's native Web
 * Crypto API (available in every modern browser, including on HTTPS
 * PWAs — no npm package required). Returns a lowercase hex string.
 */
export async function hashPin(pin) {
  const encoder = new TextEncoder();
  const data = encoder.encode(pin);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Strips anything that isn't a digit, so Persian-keyboard input still
 * compares correctly against the stored PIN.
 */
export function normalizePinInput(value) {
  if (typeof value !== 'string') return '';
  const persianDigits = '۰۱۲۳۴۵۶۷۸۹';
  const arabicDigits = '٠١٢٣٤٥٦٧٨٩';
  let result = '';
  for (const ch of value) {
    const pIndex = persianDigits.indexOf(ch);
    const aIndex = arabicDigits.indexOf(ch);
    if (pIndex !== -1) result += String(pIndex);
    else if (aIndex !== -1) result += String(aIndex);
    else if (/\d/.test(ch)) result += ch;
  }
  return result;
}

// ---------------------------------------------------------------------
// Local cache helpers (used so PIN verification works fully offline)
// ---------------------------------------------------------------------
function getCachedPinHash() {
  try {
    const cached = localStorage.getItem(PIN_HASH_CACHE_KEY);
    return cached || null;
  } catch {
    return null;
  }
}

function setCachedPinHash(hash) {
  try {
    localStorage.setItem(PIN_HASH_CACHE_KEY, hash);
  } catch {
    // localStorage unavailable — offline PIN verification will fall
    // back to the bundled default hash instead.
  }
}

/**
 * Fetches the current PIN hash from Supabase and refreshes the local
 * cache. Safe to call opportunistically (e.g. on app start, whenever
 * online) — failures are swallowed since the cached/default hash is
 * always available as a fallback.
 */
export async function refreshPinHashCache() {
  try {
    const { data, error } = await supabase
      .from('app_settings')
      .select('owner_pin_hash')
      .eq('id', true)
      .single();
    if (error) throw error;
    if (data?.owner_pin_hash) {
      setCachedPinHash(data.owner_pin_hash);
      return data.owner_pin_hash;
    }
    return null;
  } catch (err) {
    console.error('خطا در دریافت رمز مالک از سرور:', err);
    return null;
  }
}

/**
 * Returns the hash to verify against right now: cached value if
 * present, otherwise the bundled default. This always returns
 * synchronously, which is what lets PIN verification work instantly
 * offline with no loading state.
 */
function getVerificationHash() {
  return getCachedPinHash() || DEFAULT_PIN_HASH;
}

/**
 * Verifies a candidate PIN against the current hash (cached, so this
 * works offline). Returns a boolean.
 */
export async function verifyPin(candidatePin) {
  const normalized = normalizePinInput(candidatePin);
  if (normalized.length !== 4) return false;
  const candidateHash = await hashPin(normalized);
  return candidateHash === getVerificationHash();
}

/**
 * Changes the owner PIN: hashes the new PIN, writes it to Supabase,
 * and updates the local cache so the new PIN works offline right
 * away. Requires an online connection (the new PIN must reach
 * Supabase so other devices/sessions stay in sync) — callers should
 * check connectivity before calling this and show an appropriate
 * message if offline.
 */
export async function changePin(newPin) {
  const normalized = normalizePinInput(newPin);
  if (normalized.length !== 4) {
    throw new Error('PIN must be exactly 4 digits');
  }
  const newHash = await hashPin(normalized);

  const { error } = await supabase
    .from('app_settings')
    .update({ owner_pin_hash: newHash, updated_at: new Date().toISOString() })
    .eq('id', true);

  if (error) throw error;

  setCachedPinHash(newHash);
  return true;
}

/**
 * One-time bootstrap: if there is no cached hash yet (very first run
 * on this device), seed the cache with the bundled default so the
 * very first PIN screen — even if opened offline before ever
 * reaching Supabase — still accepts '1234' as documented.
 */
export function ensureDefaultCacheSeeded() {
  if (!getCachedPinHash()) {
    setCachedPinHash(DEFAULT_PIN_HASH);
  }
}

export { DEFAULT_PIN };
