/**
 * Heal6 Offline Edge Storage & Auto-Synchronization Manager.
 * Uses client-side IndexedDB to reliably store offline patient assessments and
 * automatically dispatches them to the FastAPI cloud backend upon network restoration.
 */

const DB_NAME = 'Heal6EdgeDB'
const DB_VERSION = 1
const STORE_NAME = 'pending_assessments'

function normalizeOwnerKey(ownerKey) {
  return String(ownerKey || 'walkin').trim().toLowerCase() || 'walkin'
}

/**
 * Opens or initializes the IndexedDB database.
 */
function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)

    request.onupgradeneeded = (event) => {
      const db = event.target.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' })
        store.createIndex('sync_status', 'sync_status', { unique: false })
        store.createIndex('created_at', 'created_at', { unique: false })
      }
    }

    request.onsuccess = () => resolve(request.result)
    request.onerror = (event) => reject(event.target.error)
  })
}

/**
 * Saves an edge-inferred clinical assessment locally in IndexedDB.
 */
export async function saveOfflineAssessment(assessmentData, imageFileOrBlob = null, cropData = null, ownerKey = 'walkin') {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    const store = tx.objectStore(STORE_NAME)

    const record = {
      id: assessmentData.id || `EDGE-${Date.now()}`,
      ownerKey: normalizeOwnerKey(ownerKey),
      sync_status: 'PENDING_SYNC',
      created_at: new Date().toISOString(),
      assessment: assessmentData,
      imageBlob: imageFileOrBlob,
      cropData: cropData || assessmentData.cropData || null
    }

    const request = store.put(record)
    request.onsuccess = () => {
      console.log(`💾 [Heal6 Storage] Offline assessment saved to IndexedDB: ${record.id}`)
      resolve(record)
    }
    request.onerror = (e) => reject(e.target.error)
  })
}

let isSyncInFlight = false

/**
 * Retrieves all pending unsynced assessments using the sync_status index.
 */
export async function getPendingAssessments(ownerKey = null) {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly')
    const store = tx.objectStore(STORE_NAME)
    const idx = store.index('sync_status')
    const request = idx.getAll('PENDING_SYNC')

    request.onsuccess = () => {
      const all = request.result || []
      if (ownerKey === null || ownerKey === undefined) {
        resolve(all)
        return
      }
      const targetOwner = normalizeOwnerKey(ownerKey)
      resolve(all.filter((r) => normalizeOwnerKey(r.ownerKey) === targetOwner))
    }
    request.onerror = (e) => reject(e.target.error)
  })
}

/**
 * Returns count of pending offline records awaiting cloud sync.
 */
export async function getPendingSyncCount(ownerKey = null) {
  const pending = await getPendingAssessments(ownerKey)
  return pending.length
}

/**
 * Permanently purges a synced assessment (including its unencrypted local wound photo Blob)
 * from IndexedDB immediately after cloud upload succeeds so PHI never lingers on disk.
 */
export async function markAssessmentSynced(id) {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    const store = tx.objectStore(STORE_NAME)
    const delReq = store.delete(id)
    delReq.onsuccess = () => resolve(true)
    delReq.onerror = (e) => reject(e.target.error)
  })
}

/**
 * Startup hygiene: removes any legacy SYNCED records containing unencrypted photo Blobs.
 */
export async function purgeSyncedOfflineRecords() {
  try {
    const db = await openDB()
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      const store = tx.objectStore(STORE_NAME)
      const idx = store.index('sync_status')
      const req = idx.getAllKeys('SYNCED')
      req.onsuccess = () => {
        const keys = req.result || []
        keys.forEach((k) => store.delete(k))
        resolve(keys.length)
      }
      req.onerror = () => resolve(0)
    })
  } catch {
    return 0
  }
}

/**
 * Synchronizes all pending offline assessments to the FastAPI backend.
 */
export async function syncPendingAssessmentsToCloud(apiUploadFn, ownerKeyOrGetter = null) {
  if (isSyncInFlight) return { count: 0, synced: 0, skipped: true }
  isSyncInFlight = true
  try {
    const activeOwner = typeof ownerKeyOrGetter === 'function' ? ownerKeyOrGetter() : ownerKeyOrGetter
    const pending = await getPendingAssessments(activeOwner)
    if (pending.length === 0) return { count: 0, synced: 0 }

    console.log(`🔄 [Heal6 Sync] Attempting to synchronize ${pending.length} offline assessments to cloud...`)
    let syncedCount = 0
    const syncedResults = []

    for (const record of pending) {
      try {
        const a = record.assessment
        const payload = {
          imageFile: record.imageBlob,
          isHindfoot: a.radarData?.[0]?.value > 0 || a.siteScore === 1,
          hasIschemia: a.radarData?.[1]?.value > 0 || a.ischemiaScore === 1,
          hasNeuropathy: a.radarData?.[2]?.value > 0 || a.neuropathyScore === 1,
          hasInfection: Boolean(a.hasInfection || a.infectionScore === 1 || a.bacterialScore === 1 || a.sinbadBreakdown?.infectionScore === 1),
          isDeep: a.radarData?.[5]?.value > 0 || a.depthScore === 1,
          name: a.patientName || a.name,
          age: a.patientAge || a.age,
          gender: a.patientGender || a.gender,
          diabetesType: a.diabetesType,
          hba1c: a.hba1c || '',
          consentAccepted: Boolean(a.consentAccepted ?? true),
          id: a.id,
          patientId: a.id,
          locationLabel: a.locationLabel,
          cropData: record.cropData || a.cropData || null
        }

        const res = await apiUploadFn(record.imageBlob, payload)

        if (res && (res.success || res.reportNumber || res.assessmentId || res.patient_id || res.id)) {
          const cloudData = res.data || res
          await markAssessmentSynced(record.id, cloudData)
          syncedCount++
          syncedResults.push({ localId: record.id, cloudResponse: cloudData })
          console.log(`✅ [Heal6 Sync] Successfully synced offline record ${record.id} to cloud.`)
        }
      } catch (err) {
        console.warn(`⚠️ [Heal6 Sync] Failed to sync record ${record.id}:`, err)
      }
    }

    return { count: pending.length, synced: syncedCount, syncedResults }
  } finally {
    isSyncInFlight = false
  }
}

/**
 * Deletes every cached offline assessment from IndexedDB (for shared-device / kiosk sign-out hygiene).
 */
export async function clearAllOfflineAssessments() {
  if (typeof indexedDB === 'undefined') return
  try {
    const db = await openDB()
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      const store = tx.objectStore(STORE_NAME)
      const req = store.clear()
      req.onsuccess = () => resolve()
      req.onerror = (event) => reject(event.target.error)
    })
  } catch {
    // Best-effort cleanup
  }
}

/**
 * Removes any pending offline assessments belonging to a different patient/walk-in owner
 * so switching accounts on a shared browser/tablet never cross-uploads another patient's PHI.
 */
export async function clearOfflineAssessmentsForOtherOwners(activeOwnerKey) {
  if (typeof indexedDB === 'undefined') return 0
  const targetOwner = normalizeOwnerKey(activeOwnerKey)
  try {
    const db = await openDB()
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      const store = tx.objectStore(STORE_NAME)
      const req = store.getAll()
      req.onsuccess = () => {
        const rows = req.result || []
        let removed = 0
        rows.forEach((row) => {
          if (normalizeOwnerKey(row.ownerKey) !== targetOwner) {
            store.delete(row.id)
            removed++
          }
        })
        resolve(removed)
      }
      req.onerror = () => resolve(0)
    })
  } catch {
    return 0
  }
}

/**
 * Registers automatic background synchronization when the browser reconnects to internet.
 * Returns an unregister cleanup function.
 */
export function registerAutoSync(apiUploadFn, onSyncComplete = null, ownerKeyOrGetter = null) {
  const onOnline = async () => {
    console.log('🌐 [Heal6 Network] Online connection restored! Triggering cloud synchronization...')
    const result = await syncPendingAssessmentsToCloud(apiUploadFn, ownerKeyOrGetter)
    if (onSyncComplete) onSyncComplete(result)
  }
  window.addEventListener('online', onOnline)
  return () => window.removeEventListener('online', onOnline)
}
