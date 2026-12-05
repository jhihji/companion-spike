import * as THREE from 'three';

export interface Tint { id: string; label: string; color: number | null }
/** Farbtöne für Oberteil und Hose. Wirkt als Multiplikation: helle Kleidung nimmt die Farbe voll an, dunkle kaum. */
export const TINTS: Tint[] = [
  { id: 'original', label: 'Original', color: null },
  { id: 'cream', label: 'Cream', color: 0xf3e6c8 }, { id: 'rose', label: 'Rose', color: 0xf2a0b6 }, { id: 'red', label: 'Red', color: 0xe25555 },
  { id: 'sky', label: 'Sky', color: 0x9cc4f2 }, { id: 'mint', label: 'Mint', color: 0xa4dcbd }, { id: 'lavender', label: 'Lavender', color: 0xc3b1ee },
  { id: 'sand', label: 'Sand', color: 0xe3cfa8 }, { id: 'navy', label: 'Navy', color: 0x3c4a73 }, { id: 'black', label: 'Black', color: 0x2c2c31 },
];
export const tintColor = (id: string): number | null => TINTS.find((t) => t.id === id)?.color ?? null;

/** Rolle eines Materials nach VRoid-Namensschema ("Tops_01_CLOTH", "Bottoms_01_CLOTH"). */
export function roleOf(name: string): 'tops' | 'bottoms' | null {
  if (/(^|[_\s])(tops?|onepiece|dress)([_\s\d]|$)/i.test(name)) return 'tops';
  if (/(^|[_\s])(bottoms?|skirt|pants)([_\s\d]|$)/i.test(name)) return 'bottoms';
  return null;
}

type Tintable = THREE.Material & { color?: THREE.Color; shadeColorFactor?: THREE.Color };

/** Färbt Oberteil und Hose; "original" stellt die gespeicherten Ursprungsfarben wieder her. */
export function applyTints(root: THREE.Object3D, tops: string, bottoms: string): { tops: number; bottoms: number } {
  const count = { tops: 0, bottoms: 0 };
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const m of (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as Tintable[]) {
      const role = roleOf(m.name ?? '');
      if (!role || !m.color) continue;
      m.userData.baseColor ??= m.color.clone();
      if (m.shadeColorFactor) m.userData.baseShade ??= m.shadeColorFactor.clone();
      const c = tintColor(role === 'tops' ? tops : bottoms);
      m.color.copy(m.userData.baseColor as THREE.Color);
      if (m.shadeColorFactor && m.userData.baseShade) m.shadeColorFactor.copy(m.userData.baseShade as THREE.Color);
      if (c !== null) { const t = new THREE.Color(c); m.color.multiply(t); m.shadeColorFactor?.multiply(t); }
      count[role]++;
    }
  });
  return count;
}

const mat = (c: number) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.9, metalness: 0 });

/** Kleine, selbst gebaute Kopfbedeckung. k = Kopfgröße relativ zu einem Standardkopf (ca. 0,26 m bis zum Scheitel). */
export function buildHat(kind: 'santa' | 'party', k: number): THREE.Group {
  const g = new THREE.Group(); g.name = 'mika-hat';
  if (kind === 'santa') {
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.1 * k, 0.2 * k, 28), mat(0xc62828)); cone.position.y = 0.1 * k;
    const brim = new THREE.Mesh(new THREE.TorusGeometry(0.1 * k, 0.024 * k, 12, 32), mat(0xf5f5f5)); brim.rotation.x = Math.PI / 2;
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.03 * k, 16, 12), mat(0xf5f5f5)); ball.position.set(0.035 * k, 0.2 * k, 0);
    cone.rotation.z = -0.18; cone.position.x = -0.018 * k;
    g.add(cone, brim, ball); g.rotation.z = 0.12;
  } else {
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.065 * k, 0.17 * k, 24), mat(0xff6fae)); cone.position.y = 0.085 * k;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.052 * k, 0.008 * k, 8, 24), mat(0xffd54f)); ring.rotation.x = Math.PI / 2; ring.position.y = 0.05 * k;
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.02 * k, 12, 10), mat(0xffd54f)); ball.position.y = 0.175 * k;
    g.add(cone, ring, ball); g.position.x = 0.045 * k; g.rotation.z = -0.28;
  }
  return g;
}
