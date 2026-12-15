/**
 * Heal6 Client-Side Edge AI Inference Engine (Strictly Lazy-Loaded).
 * Powered by ONNX Runtime Web (WebAssembly).
 *
 * IMPORTANT: onnxruntime-web and the 143 MB ONNX models are NEVER fetched on
 * page load. They are dynamically imported ONLY if the device is offline or the
 * cloud server is unreachable and offline fallback screening is triggered.
 */

let ortModule = null
let convnextSession = null
let unetSession = null
let loadingPromise = null

const IMAGE_SIZE = 224
const IMAGENET_MEAN = [0.485, 0.456, 0.406]
const IMAGENET_STD = [0.229, 0.224, 0.225]

async function loadOrtRuntime() {
  if (ortModule) return ortModule
  const ort = await import('onnxruntime-web/wasm')
  const isIsolated = typeof window !== 'undefined' && window.crossOriginIsolated
  ort.env.wasm.numThreads = isIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1
  ort.env.wasm.simd = true
  ort.env.wasm.wasmPaths = '/ort-wasm/'
  ortModule = ort
  return ort
}

const EDGE_MODELS_BASE = (import.meta.env.VITE_EDGE_MODELS_BASE_URL || '/models').replace(/\/+$/, '')
const EDGE_MODEL_URLS = [
  `${EDGE_MODELS_BASE}/wound_detect_convnext.onnx`,
  `${EDGE_MODELS_BASE}/wound_segment_edge_unet.onnx`
]

function isIosOrLowMemoryBrowser() {
  if (typeof navigator === 'undefined') return false
  if (navigator.deviceMemory && navigator.deviceMemory <= 2) return true
  const ua = navigator.userAgent || ''
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

function isConstrainedCellularConnection() {
  if (typeof navigator === 'undefined' || !navigator.onLine) return false
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection
  if (!conn) return false
  if (conn.saveData) return true
  const eff = String(conn.effectiveType || '').toLowerCase()
  return eff === 'slow-2g' || eff === '2g' || eff === '3g'
}

export async function checkEdgeModelsAvailable() {
  if (typeof window === 'undefined') return { available: false, reason: 'No browser environment' }
  try {
    // Check Service Worker cache first when offline or on metered cellular
    if (typeof caches !== 'undefined') {
      let allCached = true
      for (const url of EDGE_MODEL_URLS) {
        const match = await caches.match(url)
        const ctype = (match?.headers?.get('content-type') || '').toLowerCase()
        if (!match || !match.ok || ctype.includes('text/html')) {
          allCached = false
          break
        }
      }
      if (allCached) return { available: true, source: 'cache' }
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return {
        available: false,
        reason: 'On-device AI models are not cached offline yet. Your photo will be queued safely and analyzed automatically when signal returns.'
      }
    }
    if (isIosOrLowMemoryBrowser()) {
      return {
        available: false,
        reason: 'Mobile Safari / low-RAM device detected; photo will be queued safely for cloud clinic AI instead of downloading large WASM weights.'
      }
    }
    if (isConstrainedCellularConnection()) {
      return {
        available: false,
        reason: 'Data-saver or slow cellular connection detected; photo will be queued safely for cloud sync instead of downloading ~140 MB offline AI models.'
      }
    }
    for (const modelUrl of EDGE_MODEL_URLS) {
      const res = await fetch(modelUrl, { method: 'HEAD' })
      const ctype = (res.headers.get('content-type') || '').toLowerCase()
      if (!res.ok || ctype.includes('text/html')) {
        return {
          available: false,
          reason: 'Offline ONNX weights are not hosted on this deployment. Your photo will be queued safely for cloud clinic AI sync.'
        }
      }
    }
    return { available: true, source: 'network' }
  } catch {
    return {
      available: false,
      reason: 'Offline ONNX models are currently unreachable. Your photo will be queued safely for cloud sync.'
    }
  }
}

export async function initializeEdgeModels(onProgress = null) {
  if (convnextSession && unetSession && ortModule) {
    return { ort: ortModule, convnextSession, unetSession }
  }

  if (loadingPromise) {
    return loadingPromise
  }

  loadingPromise = (async () => {
    const precheck = await checkEdgeModelsAvailable()
    if (!precheck.available) {
      throw new Error(precheck.reason || 'On-device AI models unavailable.')
    }
    const ort = await loadOrtRuntime()
    const options = {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all'
    }
    try {
      if (onProgress) onProgress({ status: 'loading_classifier', progress: 20 })
      convnextSession = await ort.InferenceSession.create(EDGE_MODEL_URLS[0], options)

      if (onProgress) onProgress({ status: 'loading_segmenter', progress: 60 })
      unetSession = await ort.InferenceSession.create(EDGE_MODEL_URLS[1], options)

      if (onProgress) onProgress({ status: 'ready', progress: 100 })
      return { ort, convnextSession, unetSession }
    } finally {
      loadingPromise = null
    }
  })()

  return loadingPromise
}

async function preprocessImageToTensor(ort, imageSource) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    let objectUrl = null

    img.onload = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl)
      const canvas = document.createElement('canvas')
      canvas.width = IMAGE_SIZE
      canvas.height = IMAGE_SIZE
      const ctx = canvas.getContext('2d')
      ctx.drawImage(img, 0, 0, IMAGE_SIZE, IMAGE_SIZE)

      const imgData = ctx.getImageData(0, 0, IMAGE_SIZE, IMAGE_SIZE).data
      const float32Data = new Float32Array(3 * IMAGE_SIZE * IMAGE_SIZE)

      for (let i = 0; i < IMAGE_SIZE * IMAGE_SIZE; i++) {
        const r = imgData[i * 4] / 255.0
        const g = imgData[i * 4 + 1] / 255.0
        const b = imgData[i * 4 + 2] / 255.0

        float32Data[i] = (r - IMAGENET_MEAN[0]) / IMAGENET_STD[0]
        float32Data[IMAGE_SIZE * IMAGE_SIZE + i] = (g - IMAGENET_MEAN[1]) / IMAGENET_STD[1]
        float32Data[2 * IMAGE_SIZE * IMAGE_SIZE + i] = (b - IMAGENET_MEAN[2]) / IMAGENET_STD[2]
      }

      const tensor = new ort.Tensor('float32', float32Data, [1, 3, IMAGE_SIZE, IMAGE_SIZE])
      resolve({
        tensor,
        rgbPixels224: imgData,
        originalWidth: img.naturalWidth || img.width,
        originalHeight: img.naturalHeight || img.height
      })
    }

    img.onerror = (err) => {
      if (objectUrl) URL.revokeObjectURL(objectUrl)
      reject(new Error('Failed to load image for edge preprocessing: ' + err))
    }

    if (typeof imageSource === 'string') {
      img.src = imageSource
    } else if (imageSource instanceof Blob || imageSource instanceof File) {
      objectUrl = URL.createObjectURL(imageSource)
      img.src = objectUrl
    } else {
      reject(new Error('Unsupported image source type for edge inference'))
    }
  })
}

function postprocessMask(outputTensor, rgbPixels224, originalWidth, originalHeight) {
  const data = outputTensor.data
  const maskCanvas = document.createElement('canvas')
  maskCanvas.width = IMAGE_SIZE
  maskCanvas.height = IMAGE_SIZE
  const ctx = maskCanvas.getContext('2d')
  const imgData = ctx.createImageData(IMAGE_SIZE, IMAGE_SIZE)

  let woundPixels224 = 0
  let granPx = 0
  let sloughPx = 0
  let necroticPx = 0

  for (let i = 0; i < IMAGE_SIZE * IMAGE_SIZE; i++) {
    const val = 1.0 / (1.0 + Math.exp(-data[i]))
    if (val > 0.5) {
      woundPixels224++
      const r = rgbPixels224 ? rgbPixels224[i * 4] : 180
      const g = rgbPixels224 ? rgbPixels224[i * 4 + 1] : 90
      const b = rgbPixels224 ? rgbPixels224[i * 4 + 2] : 90
      const luma = 0.299 * r + 0.587 * g + 0.114 * b

      if (luma < 85 && r - g < 28) {
        necroticPx++
        imgData.data[i * 4] = 136
        imgData.data[i * 4 + 1] = 19
        imgData.data[i * 4 + 2] = 55
        imgData.data[i * 4 + 3] = 185
      } else if (g > 110 && r > 120 && r - b > 35 && r - g < 45) {
        sloughPx++
        imgData.data[i * 4] = 250
        imgData.data[i * 4 + 1] = 204
        imgData.data[i * 4 + 2] = 21
        imgData.data[i * 4 + 3] = 165
      } else {
        granPx++
        imgData.data[i * 4] = 244
        imgData.data[i * 4 + 1] = 63
        imgData.data[i * 4 + 2] = 94
        imgData.data[i * 4 + 3] = 155
      }
    } else {
      imgData.data[i * 4 + 3] = 0
    }
  }

  ctx.putImageData(imgData, 0, 0)

  const finalCanvas = document.createElement('canvas')
  finalCanvas.width = originalWidth
  finalCanvas.height = originalHeight
  const finalCtx = finalCanvas.getContext('2d')
  finalCtx.imageSmoothingEnabled = false
  finalCtx.drawImage(maskCanvas, 0, 0, originalWidth, originalHeight)

  const maskBase64 = finalCanvas.toDataURL('image/png')
  const scale = (originalWidth / IMAGE_SIZE) * (originalHeight / IMAGE_SIZE)
  const totalWoundPixels = Math.round(woundPixels224 * scale)

  let tissueBreakdown = { granulation: 0.0, slough: 0.0, necrotic: 0.0 }
  if (woundPixels224 > 0) {
    const gran = Math.round((granPx / woundPixels224) * 1000) / 10
    const slough = Math.round((sloughPx / woundPixels224) * 1000) / 10
    const necrotic = Math.max(0, Math.round((100 - gran - slough) * 10) / 10)
    tissueBreakdown = { granulation: gran, slough, necrotic }
  }

  return {
    maskBase64,
    totalWoundPixels,
    woundPixels224,
    tissueBreakdown
  }
}

export async function runEdgeInference({
  imageSource,
  isHindfoot = false,
  hasIschemia = false,
  hasNeuropathy = false,
  hasInfection = false,
  isDeep = false,
  patientName = 'Walk-In Patient',
  patientAge = null,
  patientGender = 'Male',
  diabetesType = 'Type 2 DM',
  patientId = null,
  locationLabel = null,
  onProgress = null
}) {
  const startTime = performance.now()
  const { ort, convnextSession: convnext, unetSession: unet } = await initializeEdgeModels(onProgress)
  const { tensor, rgbPixels224, originalWidth, originalHeight } = await preprocessImageToTensor(ort, imageSource)

  let convnextResults = null
  let unetResults = null

  try {
    // 1. ConvNeXt Ulcer Gatekeeper
    convnextResults = await convnext.run({ input: tensor })
    const convnextOutputKey = convnextResults.logits ? 'logits' : Object.keys(convnextResults)[0]
    const logits = convnextResults[convnextOutputKey]?.data || new Float32Array([1.5, -0.5])

    const maxLogit = Math.max(logits[0], logits[1])
    const exp0 = Math.exp(logits[0] - maxLogit)
    const exp1 = Math.exp(logits[1] - maxLogit)
    const sumExp = exp0 + exp1
    const probUlcer = exp0 / sumExp
    const isUlcer = probUlcer > 0.5
    const convnextConfidence = Math.round((isUlcer ? probUlcer : 1.0 - probUlcer) * 1000) / 10

    // 2. U-Net Segmentation
    unetResults = await unet.run({ input: tensor })
    const unetOutputKey = Object.keys(unetResults)[0]
    const maskOutputTensor = unetResults[unetOutputKey]
    const { maskBase64, totalWoundPixels, woundPixels224, tissueBreakdown: segTissue } = postprocessMask(
      maskOutputTensor,
      rgbPixels224,
      originalWidth,
      originalHeight
    )

    // 3. Resolution-normalized calibration matching backend get_fallback_pixels_per_cm (fixes 12MP ~39x area overestimation!)
    const maxDim = Math.max(Number(originalWidth) || 640, Number(originalHeight) || 640)
    const calibrationFactor = Math.round(42.0 * Math.max(1.0, maxDim / 640.0) * 10) / 10
    const isAuthenticWound = (isUlcer || isDeep) && woundPixels224 >= 25
    const rawEdgeArea = totalWoundPixels / (calibrationFactor * calibrationFactor)
    const woundAreaCm2 = isAuthenticWound
      ? Math.min(150.0, Math.max(0.01, Math.round(rawEdgeArea * 100) / 100))
      : 0.0

    const tissueBreakdown = isAuthenticWound
      ? segTissue
      : { intact_epithelium: 100.0, granulation: 0.0, slough: 0.0, necrotic: 0.0 }

    // Separate binary ulcer presence probability from visual biofilm/devitalized tissue signal (matching backend)
    const ulcerProbabilityPercent = Math.round(probUlcer * 1000) / 10
    const necroticPct = Number(tissueBreakdown.necrotic || 0)
    const sloughPct = Number(tissueBreakdown.slough || 0)
    const biofilmSignal = Math.min(92.0, Math.round((necroticPct * 0.85 + sloughPct * 0.55) * 10) / 10)
    const infectionRiskPercent =
      !isAuthenticWound && !hasInfection
        ? 0.0
        : hasInfection
          ? Math.max(78.5, biofilmSignal)
          : biofilmSignal

    // 4. Deterministic IWGDF SINBAD Scoring (0 to 6) aligned with backend thresholds
    const site = isAuthenticWound && isHindfoot ? 1 : 0
    const ischemia = hasIschemia ? 1 : 0
    const neuropathy = hasNeuropathy ? 1 : 0
    const bacterial = (hasInfection || (isAuthenticWound && (necroticPct >= 30.0 || infectionRiskPercent >= 60.0))) ? 1 : 0
    const area = isAuthenticWound && woundAreaCm2 >= 1.0 ? 1 : 0
    const depth = isAuthenticWound && isDeep ? 1 : 0
    const calculatedSinbad = site + ischemia + neuropathy + bacterial + area + depth

    const isHighRisk = calculatedSinbad >= 4 || (isAuthenticWound && (necroticPct >= 30.0 || woundAreaCm2 >= 5.0))
    const isModerateRisk = !isHighRisk && (calculatedSinbad >= 2 || isAuthenticWound)

    let triageLevel = 'LOW RISK'
    let triageColor = '#10b981'
    let triageBg = '#ecfdf5'
    let healingEstimateWeeks = 'Intact Skin (Routine Surveillance)'

    if (isHighRisk) {
      triageLevel = 'CRITICAL SURGICAL EMERGENCY'
      triageColor = '#f43f5e'
      triageBg = '#fff1f2'
      healingEstimateWeeks = '20 - 28 Weeks'
    } else if (isModerateRisk) {
      triageLevel = 'MODERATE RISK'
      triageColor = '#f59e0b'
      triageBg = '#fffbeb'
      healingEstimateWeeks = isAuthenticWound ? '8 - 12 Weeks' : 'Intact Skin (Elevated Risk)'
    }

    const executionTimeMs = Math.round(performance.now() - startTime)
    const generatedId = patientId || `P-EDGE-${Date.now().toString().slice(-4)}`
    const parsedAgeNum = Number(patientAge)

    return {
      isOfflineEdge: true,
      executionTimeMs,
      hardwareProvider: 'On-Device WebAssembly (CPU — Preliminary Uncalibrated Estimate)',
      id: generatedId,
      patient_id: generatedId,
      patientName,
      patientAge: Number.isFinite(parsedAgeNum) && parsedAgeNum > 0 ? parsedAgeNum : null,
      patientGender,
      diabetesType,
      hba1c: 'Not recorded',
      locationLabel: locationLabel || (isHindfoot ? 'Plantar Hindfoot / Midfoot' : 'Plantar Forefoot'),
      calculatedSinbad,
      sinbad_score: calculatedSinbad,
      sinbadBreakdown: {
        totalScore: calculatedSinbad,
        maxPossibleScore: 6,
        siteScore: site,
        ischemiaScore: ischemia,
        neuropathyScore: neuropathy,
        infectionScore: bacterial,
        areaScore: area,
        depthScore: depth,
      },
      woundAreaCm2,
      arucoCalibration: calibrationFactor,
      arucoDetected: false,
      areaIsUncalibrated: true,
      ulcerProbabilityPercent,
      infectionRiskPercent,
      convnextConfidence,
      tissueBreakdown,
      tissue_granulation_percent: tissueBreakdown.granulation,
      tissue_slough_percent: tissueBreakdown.slough,
      tissue_necrotic_percent: tissueBreakdown.necrotic,
      aiMaskImage: isAuthenticWound ? maskBase64 : '',
      mask_image: isAuthenticWound ? maskBase64 : '',
      healingEstimateWeeks,
      triageLevel,
      triageColor,
      triageBg,
      radarData: [
        { axis: 'Site (Hindfoot)', value: site * 100, label: site ? 'Hindfoot (1)' : 'Forefoot (0)' },
        { axis: 'Ischemia', value: ischemia * 100, label: ischemia ? 'Reduced (1)' : 'Normal (0)' },
        { axis: 'Neuropathy', value: neuropathy * 100, label: neuropathy ? 'Loss (1)' : 'Intact (0)' },
        { axis: 'Bacterial Load', value: bacterial * 100, label: bacterial ? 'High (1)' : 'Low (0)' },
        { axis: 'Area (>=1cm²)', value: area * 100, label: `${woundAreaCm2}cm² (${area})` },
        { axis: 'Depth (Bone/Fascia)', value: depth * 100, label: depth ? 'Deep (1)' : 'Superficial (0)' }
      ],
      clinicalProtocol: {
        recommendation: isHighRisk
          ? 'Urgent surgical/vascular specialist escalation required within 24-48 hours.'
          : isModerateRisk
            ? 'Schedule a podiatry clinic review within 7 days.'
            : 'Routine home monitoring and protective foot-care regimen.',
        actionDeadline: isHighRisk ? 'Within 24-48 hours' : isModerateRisk ? 'Within 7 days' : 'Routine 30-day review',
        doctorFeedback: 'On-device preliminary screening completed (uncalibrated area estimate). Report queued for cloud synchronization and physician verification. Not a standalone medical diagnosis.',
        medications: []
      },
      actionPlan: {
        headline: isHighRisk
          ? 'Urgent multidisciplinary diabetic foot care with specialist evaluation.'
          : (isAuthenticWound ? 'Outpatient podiatric wound management & protective offloading.' : 'Preventive diabetic foot care (intact skin).'),
        debridement: !isAuthenticWound
          ? 'No wound debridement indicated (intact skin).'
          : hasIschemia
            ? 'Defer sharp debridement until arterial perfusion is confirmed by vascular exam.'
            : (isDeep ? 'Evaluate for specialist surgical debridement (confirm adequate perfusion first).' : 'Conservative peri-wound hyperkeratosis management as clinically indicated.'),
        offloading: !isAuthenticWound
          ? 'Protective cushioned diabetic footwear.'
          : (hasIschemia || bacterial === 1 || isDeep)
            ? 'Removable knee-high offloading walker / protective offloading (non-removable TCC contraindicated with ischemia, active infection, or deep tissue involvement).'
            : (isHindfoot ? 'Consider non-removable knee-high offloading after confirming absence of ischemia or active infection.' : 'Custom molded neuropathic orthotics with metatarsal relief.'),
        dressing: !isAuthenticWound
          ? 'No wound dressing indicated (intact skin).'
          : (bacterial
              ? 'Hydrofiber silver antimicrobials with alginate barrier changed q48h.'
              : 'Moisture-retentive non-adherent dressing with secondary polyurethane foam.'),
        consultation: (isHighRisk || hasIschemia || isDeep)
          ? 'Urgent Vascular / Multidisciplinary Consult within 24-48 hours.'
          : (isModerateRisk ? 'Podiatry clinic review within 7 days.' : 'Routine preventive foot checkup.')
      }
    }
  } finally {
    // Deterministically release WASM linear memory tensors
    try { tensor?.dispose?.() } catch { }
    try {
      if (convnextResults) Object.values(convnextResults).forEach(t => t?.dispose?.())
      if (unetResults) Object.values(unetResults).forEach(t => t?.dispose?.())
    } catch { }
  }
}