/** 画質プリセット。shadow は 1 カスケードの解像度、maxPixels は出力の総画素数の上限、render は出力に対する三次元描画の解像度の比 (残りは過去のコマから補う) */
export const QUALITY = {
  Ultra: { name: 'Ultra', maxDpr: 2, maxPixels: 6.2e6, render: 0.77, minScale: 0.6, vegetation: 1, detail: 1, shadow: 3072, shadowFar: 190, ao: { scale: 1, samples: 16 }, contact: true, ssr: true, bloom: true, probes: [13, 4, 17], probeFace: 16, envSize: 256, clouds: { width: 4096, height: 1152, strips: 160, steps: 96 }, ocean: { rings: 300, segments: 420, waves: { size: 512, count: 64, cascades: 3 } }, aniso: 8 },
  High: { name: 'High', maxDpr: 2, maxPixels: 4.6e6, render: 0.56, minScale: 0.7, vegetation: 0.8, detail: 1, shadow: 2048, shadowFar: 160, ao: { scale: 0.5, samples: 12 }, contact: true, ssr: false, bloom: true, probes: [9, 3, 12], probeFace: 16, envSize: 128, clouds: { width: 3072, height: 896, strips: 128, steps: 72 }, ocean: { rings: 230, segments: 320, waves: { size: 256, count: 52, cascades: 3 } }, aniso: 8 },
  Medium: { name: 'Medium', maxDpr: 1.5, maxPixels: 2.8e6, render: 0.6, minScale: 0.7, vegetation: 0.5, detail: 0.6, shadow: 1536, shadowFar: 120, ao: { scale: 0.5, samples: 8 }, contact: false, ssr: false, bloom: true, probes: [9, 2, 11], probeFace: 8, envSize: 128, clouds: { width: 1536, height: 480, strips: 64, steps: 56 }, ocean: { rings: 170, segments: 220, waves: { size: 256, count: 36, cascades: 3 } }, aniso: 4 },
  Low: { name: 'Low', maxDpr: 1, maxPixels: 1.5e6, render: 0.67, minScale: 0.7, vegetation: 0.25, detail: 0.3, shadow: 1024, shadowFar: 80, ao: null, contact: false, ssr: false, bloom: true, probes: null, probeFace: 8, envSize: 64, clouds: { width: 1024, height: 320, strips: 64, steps: 40 }, ocean: { rings: 120, segments: 150, waves: { size: 128, count: 28, cascades: 2 } }, aniso: 2 },
};
/** 端末性能のおおまかな推定 */
export function detectQuality(renderer) {
  const mobile = matchMedia('(pointer: coarse)').matches, gpu = renderer.backend.isWebGPUBackend === true, cores = navigator.hardwareConcurrency ?? 4;
  if (mobile) return gpu && cores >= 6 ? 'Medium' : 'Low';
  if (!gpu) return cores >= 8 ? 'Medium' : 'Low';
  return cores >= 6 ? 'High' : 'Medium';
}
