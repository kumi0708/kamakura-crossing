/** 画質プリセット。shadow は 1 カスケードの解像度、maxPixels は内部解像度の総画素数の上限 (大きな画面でも最初から重くならないように) */
export const QUALITY = {
  Ultra: { name: 'Ultra', maxDpr: 2, maxPixels: 5.2e6, minScale: 0.55, vegetation: 1, detail: 1, shadow: 3072, shadowFar: 190, ao: { scale: 1, samples: 16 }, contact: true, ssr: true, bloom: true, probes: [13, 4, 17], probeFace: 16, envSize: 256, clouds: { width: 3072, height: 860, strips: 96, steps: 96 }, ocean: { rings: 300, segments: 420, waves: { size: 512, count: 64, cascades: 3 } }, aniso: 8 },
  High: { name: 'High', maxDpr: 1.5, maxPixels: 3.3e6, minScale: 0.6, vegetation: 0.8, detail: 1, shadow: 2048, shadowFar: 160, ao: { scale: 0.5, samples: 12 }, contact: true, ssr: false, bloom: true, probes: [9, 3, 12], probeFace: 16, envSize: 128, clouds: { width: 2048, height: 640, strips: 64, steps: 72 }, ocean: { rings: 230, segments: 320, waves: { size: 256, count: 52, cascades: 3 } }, aniso: 8 },
  Medium: { name: 'Medium', maxDpr: 1.1, maxPixels: 2.1e6, minScale: 0.55, vegetation: 0.5, detail: 0.6, shadow: 1536, shadowFar: 120, ao: { scale: 0.5, samples: 8 }, contact: false, ssr: false, bloom: true, probes: [9, 2, 11], probeFace: 8, envSize: 128, clouds: { width: 1536, height: 480, strips: 64, steps: 56 }, ocean: { rings: 170, segments: 220, waves: { size: 256, count: 36, cascades: 3 } }, aniso: 4 },
  Low: { name: 'Low', maxDpr: 1, maxPixels: 1.3e6, minScale: 0.5, vegetation: 0.25, detail: 0.3, shadow: 1024, shadowFar: 80, ao: null, contact: false, ssr: false, bloom: true, probes: null, probeFace: 8, envSize: 64, clouds: { width: 1024, height: 320, strips: 64, steps: 40 }, ocean: { rings: 120, segments: 150, waves: { size: 128, count: 28, cascades: 2 } }, aniso: 2 },
};
/** 端末性能のおおまかな推定 */
export function detectQuality(renderer) {
  const mobile = matchMedia('(pointer: coarse)').matches, gpu = renderer.backend.isWebGPUBackend === true, cores = navigator.hardwareConcurrency ?? 4;
  if (mobile) return gpu && cores >= 6 ? 'Medium' : 'Low';
  if (!gpu) return cores >= 8 ? 'Medium' : 'Low';
  return cores >= 6 ? 'High' : 'Medium';
}
