import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as fbSignOut,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import {
  initializeFirestore,
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  collection,
  query,
  orderBy,
  limit,
  onSnapshot,
  deleteDoc,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = initializeFirestore(
  app,
  {
    experimentalAutoDetectLongPolling: true,
  },
  firebaseConfig.firestoreDatabaseId
);

export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account',
});

export const OWNER_ADMIN_EMAIL = 'danwil028@gmail.com';

export function isOwnerAdminUser(user: User | null | undefined): boolean {
  return Boolean(user?.email && user.emailVerified && user.email.toLowerCase() === OWNER_ADMIN_EMAIL);
}

export function subscribeAuthState(cb: (user: User | null) => void) {
  return onAuthStateChanged(auth, cb);
}

export async function getCurrentIdToken(forceRefresh = false): Promise<string | null> {
  const user = auth.currentUser;
  if (!user) return null;
  try {
    return await user.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map(provider => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function isOfflineOrUnavailable(err: any): boolean {
  const msg = String(err?.message || '').toLowerCase();
  const code = String(err?.code || '').toLowerCase();
  return (
    code === 'unavailable' ||
    msg.includes('the client is offline') ||
    msg.includes('offline') ||
    msg.includes('unavailable') ||
    msg.includes('backend')
  );
}

// Connection validation helper against Firestore backend
export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error: any) {
    if (isOfflineOrUnavailable(error)) {
      console.warn('Please check your Firebase configuration or network connectivity.');
      return false;
    }
    return false;
  }
}

// User Profile Operations
export interface UserProfileData {
  userId: string;
  displayName: string;
  email: string;
  photoURL?: string;
  createdAt: string;
  updatedAt: string;
}

export async function syncUserProfile(user: User): Promise<void> {
  const path = `user_profiles/${user.uid}`;
  try {
    const userDocRef = doc(db, 'user_profiles', user.uid);
    const nowIso = new Date().toISOString();
    const existingSnap = await getDoc(userDocRef).catch(() => null);
    const payload: Record<string, string> = {
      userId: user.uid,
      displayName: (user.displayName || 'Trader').slice(0, 100),
      email: (user.email || '').slice(0, 150),
      photoURL: (user.photoURL || '').slice(0, 500),
      updatedAt: nowIso,
    };
    if (!existingSnap || !existingSnap.exists()) {
      payload.createdAt = nowIso;
    }
    await setDoc(userDocRef, payload, { merge: true });
  } catch (err: any) {
    if (isOfflineOrUnavailable(err)) {
      console.warn('Firestore offline: user profile queued for background sync.');
      return;
    }
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// User Settings Operations (strictly matches firebase-blueprint.json & firestore.rules allowlist)
export interface UserSettingsData {
  userId: string;
  workerUrl?: string;
  selectedTimeframe?: string;
  streakThreshold?: number;
  theme?: 'dark' | 'light' | 'system';
  favoritePairs?: string[];
  watchlistPairs?: string[];
  alertSoundEnabled?: boolean;
  telegramEnabled?: boolean;
  telegramMinScore?: number;
  updatedAt?: string;
}

export async function getUserSettings(userId: string): Promise<UserSettingsData | null> {
  const path = `user_settings/${userId}`;
  try {
    const snap = await getDoc(doc(db, 'user_settings', userId));
    return snap.exists() ? (snap.data() as UserSettingsData) : null;
  } catch (err: any) {
    if (isOfflineOrUnavailable(err)) {
      console.warn('Firestore offline: returning cached/null settings.');
      return null;
    }
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function saveUserSettings(settings: UserSettingsData): Promise<void> {
  const path = `user_settings/${settings.userId}`;
  try {
    const cleanPayload: Record<string, unknown> = {
      userId: settings.userId,
      updatedAt: new Date().toISOString(),
    };
    if (typeof settings.workerUrl === 'string') cleanPayload.workerUrl = settings.workerUrl.slice(0, 300);
    if (typeof settings.selectedTimeframe === 'string') cleanPayload.selectedTimeframe = settings.selectedTimeframe.slice(0, 10);
    if (settings.theme === 'dark' || settings.theme === 'light' || settings.theme === 'system') {
      cleanPayload.theme = settings.theme;
    }
    if (typeof settings.streakThreshold === 'number' && Number.isFinite(settings.streakThreshold)) {
      cleanPayload.streakThreshold = Math.min(60, Math.max(1, settings.streakThreshold));
    }
    if (Array.isArray(settings.favoritePairs)) {
      cleanPayload.favoritePairs = settings.favoritePairs.slice(0, 30).map(p => String(p).slice(0, 20));
    }
    if (Array.isArray(settings.watchlistPairs)) {
      cleanPayload.watchlistPairs = settings.watchlistPairs.slice(0, 30).map(p => String(p).slice(0, 20));
    }
    if (typeof settings.alertSoundEnabled === 'boolean') {
      cleanPayload.alertSoundEnabled = settings.alertSoundEnabled;
    }
    if (typeof settings.telegramEnabled === 'boolean') {
      cleanPayload.telegramEnabled = settings.telegramEnabled;
    }
    if (typeof settings.telegramMinScore === 'number' && Number.isFinite(settings.telegramMinScore)) {
      cleanPayload.telegramMinScore = Math.min(10, Math.max(0, settings.telegramMinScore));
    }

    await setDoc(doc(db, 'user_settings', settings.userId), cleanPayload, { merge: true });
  } catch (err: any) {
    if (isOfflineOrUnavailable(err)) {
      console.warn('Firestore offline: settings saved to offline cache.');
      return;
    }
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// Trading Journal Operations
export interface JournalEntry {
  id: string;
  userId: string;
  pair: string;
  category: 'crypto' | 'metals' | 'inst' | 'forex';
  dir: 'LONG' | 'SHORT' | 'NEUTRAL';
  roc?: number;
  price?: number;
  notes: string;
  timestamp: number;
  createdAt: string;
}

export async function addJournalEntry(entry: Omit<JournalEntry, 'id' | 'createdAt'>): Promise<void> {
  const entryId = `entry_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const path = `users/${entry.userId}/journal/${entryId}`;
  try {
    const cleanPayload: JournalEntry = {
      id: entryId,
      userId: entry.userId,
      pair: String(entry.pair).slice(0, 30),
      category: entry.category,
      dir: entry.dir,
      notes: String(entry.notes || '').slice(0, 1000),
      timestamp: Number(entry.timestamp) || Date.now(),
      createdAt: new Date().toISOString(),
      ...(typeof entry.roc === 'number' && Number.isFinite(entry.roc) ? { roc: entry.roc } : {}),
      ...(typeof entry.price === 'number' && Number.isFinite(entry.price) ? { price: entry.price } : {}),
    };
    await setDoc(doc(db, 'users', entry.userId, 'journal', entryId), cleanPayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteJournalEntry(userId: string, entryId: string): Promise<void> {
  const path = `users/${userId}/journal/${entryId}`;
  try {
    await deleteDoc(doc(db, 'users', userId, 'journal', entryId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export function subscribeJournal(
  userId: string,
  onUpdate: (entries: JournalEntry[]) => void,
  onError?: (err: Error) => void
) {
  const path = `users/${userId}/journal`;
  const q = query(collection(db, 'users', userId, 'journal'), orderBy('timestamp', 'desc'), limit(50));
  return onSnapshot(
    q,
    snapshot => {
      const entries = snapshot.docs.map(d => d.data() as JournalEntry);
      onUpdate(entries);
    },
    error => {
      if (onError) onError(error);
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

// Pair Price & Strength-Divergence Alert Operations
export type PairAlertCondition =
  | 'abs_gte'
  | 'bull_gte'
  | 'bear_lte'
  | 'rank_extreme'
  | 'price_above'
  | 'price_below';

export interface PairAlertRule {
  id: string;
  userId?: string;
  pair: string;
  type: 'divergence' | 'price';
  condition: PairAlertCondition;
  threshold: number;
  note?: string;
  active: boolean;
  triggered: boolean;
  triggeredAt?: string;
  lastTriggeredValue?: number;
  createdAt: string;
}

export async function savePairAlertToFirestore(userId: string, rule: PairAlertRule): Promise<void> {
  const safeId = String(rule.id).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  const path = `users/${userId}/pair_alerts/${safeId}`;
  try {
    const payload: Record<string, unknown> = {
      id: safeId,
      userId,
      pair: String(rule.pair).slice(0, 20),
      type: rule.type,
      condition: rule.condition,
      threshold: Number(rule.threshold),
      active: Boolean(rule.active),
      triggered: Boolean(rule.triggered),
      createdAt: String(rule.createdAt || new Date().toISOString()).slice(0, 50),
    };
    if (rule.note !== undefined && rule.note.trim() !== '') {
      payload.note = rule.note.trim().slice(0, 200);
    }
    if (rule.triggeredAt !== undefined) {
      payload.triggeredAt = String(rule.triggeredAt).slice(0, 50);
    }
    if (rule.lastTriggeredValue !== undefined && Number.isFinite(Number(rule.lastTriggeredValue))) {
      payload.lastTriggeredValue = Number(rule.lastTriggeredValue);
    }

    await setDoc(doc(db, 'users', userId, 'pair_alerts', safeId), payload, { merge: true });
  } catch (err: any) {
    if (isOfflineOrUnavailable(err)) {
      console.warn('Firestore offline: pair alert queued for sync.');
      return;
    }
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deletePairAlertFromFirestore(userId: string, alertId: string): Promise<void> {
  const path = `users/${userId}/pair_alerts/${alertId}`;
  try {
    await deleteDoc(doc(db, 'users', userId, 'pair_alerts', alertId));
  } catch (err: any) {
    if (isOfflineOrUnavailable(err)) {
      console.warn('Firestore offline: pair alert deletion queued.');
      return;
    }
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export function subscribePairAlertsFromFirestore(
  userId: string,
  onUpdate: (rules: PairAlertRule[]) => void
) {
  const path = `users/${userId}/pair_alerts`;
  const q = query(collection(db, 'users', userId, 'pair_alerts'), orderBy('createdAt', 'desc'), limit(50));
  return onSnapshot(
    q,
    snapshot => {
      const rules = snapshot.docs.map(d => d.data() as PairAlertRule);
      onUpdate(rules);
    },
    error => {
      if (isOfflineOrUnavailable(error)) {
        return;
      }
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

// Authentication Helpers
export async function loginWithGoogle(): Promise<User> {
  try {
    const cred = await signInWithPopup(auth, googleProvider);
    syncUserProfile(cred.user).catch(err => {
      console.warn('Profile sync will continue in background / when online:', err);
    });
    return cred.user;
  } catch (error) {
    console.error('Google Sign In Error:', error);
    throw error;
  }
}

export async function logoutUser(): Promise<void> {
  await fbSignOut(auth);
}
