/** 全素材の見本帳 */
import * as THREE from 'three/webgpu';
export function create({ mats }) {
  const g = new THREE.Group();
  ['asphalt', 'concrete', 'concreteWall', 'ringConcrete', 'blockWall', 'rock', 'ballast', 'sand', 'soil', 'stucco', 'tileStone', 'roofTile', 'wood', 'paintedMetal', 'galvanized'].forEach((n, i) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(3.8, 3.8, 0.4), mats.world(n, { rust: n === 'paintedMetal' ? 0.45 : 0, tint: n === 'paintedMetal' ? 0xd8b030 : 0xffffff })); b.position.set((i % 5) * 4 - 8, 7 - Math.floor(i / 5) * 4, 0); b.castShadow = b.receiveShadow = true; g.add(b);
  });
  return { object: g };
}
