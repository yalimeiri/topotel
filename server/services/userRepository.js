import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { randomUUID } from 'crypto';

let db;
function getDb() { return db || (db = getFirestore(process.env.FIRESTORE_DATABASE || 'topotel-users')); }
const USERS_COLLECTION = 'users';

/**
 * Upsert a user profile document in Firestore.
 * Called on authenticated requests to keep lastLogin fresh
 * and create the doc on first sign-in.
 */
export async function upsertUserProfile(decodedToken) {
  const { uid, email, name, picture } = decodedToken;
  const ref = getDb().collection(USERS_COLLECTION).doc(uid);

  const doc = await ref.get();
  if (!doc.exists) {
    await ref.set({
      uid,
      email: email || null,
      displayName: name || null,
      photoURL: picture || null,
      createdAt: new Date().toISOString(),
      lastLogin: new Date().toISOString(),
      preferences: {},
      savedPlans: [],
      excelTemplates: [],
    });
  } else {
    await ref.set({ lastLogin: new Date().toISOString() }, { merge: true });
  }
}

/**
 * Get a user profile by UID.
 */
export async function getUserProfile(uid) {
  const doc = await getDb().collection(USERS_COLLECTION).doc(uid).get();
  return doc.exists ? doc.data() : null;
}

/**
 * Update user preferences (language, filters, etc.)
 * Merges into existing preferences rather than replacing.
 */
export async function updateUserPreferences(uid, preferences) {
  const ref = getDb().collection(USERS_COLLECTION).doc(uid);
  const doc = await ref.get();
  const existing = doc.exists ? (doc.data().preferences || {}) : {};
  await ref.set({ preferences: { ...existing, ...preferences } }, { merge: true });
}

// ─── Saved Plans ──────────────────────────────────────────────────────────────

export async function getSavedPlans(uid) {
  const profile = await getUserProfile(uid);
  return profile?.savedPlans || [];
}

export async function addSavedPlan(uid, { planNumber, planName, city }) {
  const ref = getDb().collection(USERS_COLLECTION).doc(uid);
  const doc = await ref.get();
  const existing = doc.exists ? (doc.data().savedPlans || []) : [];

  if (existing.some((p) => p.planNumber === planNumber)) {
    return existing;
  }

  const entry = {
    planNumber,
    planName: planName || null,
    city: city || null,
    savedAt: new Date().toISOString(),
  };

  const updated = [...existing, entry].slice(-100);
  await ref.set({ savedPlans: updated }, { merge: true });
  return updated;
}

export async function removeSavedPlan(uid, planNumber) {
  const ref = getDb().collection(USERS_COLLECTION).doc(uid);
  const doc = await ref.get();
  const existing = doc.exists ? (doc.data().savedPlans || []) : [];
  const updated = existing.filter((p) => p.planNumber !== planNumber);
  await ref.set({ savedPlans: updated }, { merge: true });
  return updated;
}

// ─── Excel Templates ──────────────────────────────────────────────────────────

export async function getExcelTemplates(uid) {
  const profile = await getUserProfile(uid);
  return profile?.excelTemplates || [];
}

export async function createExcelTemplate(uid, { name, columns, isDefault }) {
  const ref = getDb().collection(USERS_COLLECTION).doc(uid);
  const doc = await ref.get();
  let existing = doc.exists ? (doc.data().excelTemplates || []) : [];

  if (isDefault) {
    existing = existing.map((t) => ({ ...t, isDefault: false }));
  }

  const template = {
    id: randomUUID(),
    name,
    columns,
    isDefault: Boolean(isDefault),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  existing.push(template);
  await ref.set({ excelTemplates: existing }, { merge: true });
  return template;
}

export async function updateExcelTemplate(uid, templateId, updates) {
  const ref = getDb().collection(USERS_COLLECTION).doc(uid);
  const doc = await ref.get();
  let existing = doc.exists ? (doc.data().excelTemplates || []) : [];

  const idx = existing.findIndex((t) => t.id === templateId);
  if (idx === -1) return null;

  if (updates.isDefault) {
    existing = existing.map((t) => ({ ...t, isDefault: false }));
  }

  existing[idx] = {
    ...existing[idx],
    ...updates,
    updatedAt: new Date().toISOString(),
  };

  await ref.set({ excelTemplates: existing }, { merge: true });
  return existing[idx];
}

export async function deleteExcelTemplate(uid, templateId) {
  const ref = getDb().collection(USERS_COLLECTION).doc(uid);
  const doc = await ref.get();
  const existing = doc.exists ? (doc.data().excelTemplates || []) : [];
  const updated = existing.filter((t) => t.id !== templateId);
  await ref.set({ excelTemplates: updated }, { merge: true });
  return updated;
}
