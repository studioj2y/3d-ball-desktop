import * as THREE from 'three';
import { LEVEL_H } from './constants.js';
import { addContactShadow, _mbMergeToVertexColoredMesh } from './meshMaterials.js';

export function buildNaturePart(gx, gz, tile, group, assets, dynamicRefs) {
  if (tile.level === 0) return;
  const baseY = tile.level * LEVEL_H;
  const type = tile.nature.type || 'sakura';
  const seed = tile.nature.seed || (gx * 17 + gz * 31);

  const nGroup = new THREE.Group();
  nGroup.position.set(0, baseY, 0);
  if (type === 'sakura' || type === 'maple') {
    nGroup.userData.noMerge = true;
  }

  const dummyMat = assets.mat('natureDummy', () => new THREE.MeshBasicMaterial({ color: '#ffffff' }));
  const addBakeMesh = (geom, hex, px, py, pz, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, bakeAo = null) => {
    const m = new THREE.Mesh(geom, dummyMat);
    m.position.set(px, py, pz);
    m.rotation.set(rx, ry, rz);
    m.scale.set(sx, sy, sz);
    m.userData = { interactType: 'sakura', gx, gz, bakeColor: hex };
    if (bakeAo) m.userData.bakeAo = bakeAo;
    nGroup.add(m);
    return m;
  };
  const addGroundFern = (fx, fz, yaw, scale = 1.0) => {
    const fernAo = {
      mode: 'crown',
      shadowHex: '#356c52',
      highlightHex: '#9ac976',
      centerX: fx,
      centerZ: fz,
      centerY: 0.035,
      spanY: 0.09,
      maxR: 0.14 * scale,
    };
    for (let b = 0; b < 3; b++) {
      const a = yaw + b * ((Math.PI * 2) / 3);
      const blade = new THREE.BoxGeometry(0.026 * scale, 0.008 * scale, 0.115 * scale);
      blade.translate(0, 0.004 * scale, 0.048 * scale);
      addBakeMesh(blade, '#5c9a63', fx, 0.012, fz, -0.26, a, 0, 1, 1, 1, fernAo);
    }
  };

  if (type === 'sakura' || type === 'maple') {
    addContactShadow(group, assets, 0.72, 0.72, baseY + 0.007);
    const lean = ((seed % 7) - 3) * 0.032;
    const yawRot = ((seed % 11) / 11) * Math.PI * 2;
    nGroup.rotation.y = yawRot;

    // 树干烘焙冠下炭紫阴翳 AO → 暖赭树皮
    const trunkAo = {
      mode: 'trunk',
      shadowHex: '#4b3e48',
      highlightHex: '#9a7858',
      centerY: 0.28,
      spanY: 0.44,
      maxR: 0.14,
    };
    addBakeMesh(new THREE.CylinderGeometry(0.038, 0.068, 0.42, 7), '#6d4c3b', 0, 0.21, 0, 0, 0, lean, 1, 1, 1, trunkAo);
    addBakeMesh(new THREE.CylinderGeometry(0.020, 0.034, 0.24, 6), '#5d4032', -0.07, 0.41, 0.03, 0.14, 0, 0.56 + lean, 1, 1, 1, trunkAo);
    addBakeMesh(new THREE.CylinderGeometry(0.018, 0.030, 0.22, 6), '#5d4032', 0.08, 0.43, -0.04, -0.16, 0, -0.52 + lean, 1, 1, 1, trunkAo);
    addBakeMesh(new THREE.SphereGeometry(0.045, 6, 5), '#6fa857', -0.08, 0.025, 0.05, 0, 0, 0, 1.3, 0.55, 1.1);
    addGroundFern(0.11, -0.09, seed * 0.7, 0.95);

    const palette = type === 'sakura'
      ? { top: '#fff4f7', mid: '#ff96ba', low: '#d96f9b', shadow: '#b85c8c', petal: '#ffbed6', cream: '#f6f0e4' }
      : { top: '#ffe06b', mid: '#f46436', low: '#bf3a3d', shadow: '#943248', petal: '#ff9e4a', cream: '#f8e6b4' };

    const crownAo = {
      mode: 'crown',
      shadowHex: palette.shadow,
      highlightHex: palette.top,
      centerY: 0.58,
      spanY: 0.36,
      maxR: 0.34,
    };

    // 扁平笔触叶团叠层 + 顶点色内冠冷暗 AO 到顶缘暖高光渐层
    const puffs = [
      [-0.15, 0.46, 0.09, 0.19, palette.low, 0.08, -0.06],
      [0.16, 0.47, -0.08, 0.18, palette.low, -0.07, 0.06],
      [0.01, 0.53, -0.15, 0.19, palette.mid, -0.09, 0.04],
      [-0.09, 0.56, 0.13, 0.20, palette.mid, 0.07, 0.05],
      [0.15, 0.58, 0.07, 0.17, palette.mid, 0.05, -0.08],
      [0.0, 0.61, 0.0, 0.25, palette.mid, 0.0, 0.0],
      [-0.05, 0.70, 0.04, 0.17, palette.top, 0.05, 0.04],
      [0.09, 0.68, -0.05, 0.15, palette.top, -0.05, -0.05],
    ];
    for (const [bx, by, bz, r, hex, tx, tz] of puffs) {
      addBakeMesh(
        new THREE.IcosahedronGeometry(r, 1),
        hex,
        bx,
        by,
        bz,
        tx,
        bx * 2,
        tz,
        1.22,
        0.74,
        1.14,
        crownAo
      );
    }
    // 树脚散落花瓣与乳白细花点缀
    addBakeMesh(new THREE.SphereGeometry(0.028, 5, 4), palette.petal, 0.14, 0.014, 0.10, 0, 0, 0, 1.4, 0.35, 1.1);
    addBakeMesh(new THREE.SphereGeometry(0.024, 5, 4), palette.cream, -0.12, 0.012, -0.09, 0, 0, 0, 1.3, 0.35, 1.2);

    dynamicRefs.trees.push({
      mesh: nGroup,
      gx,
      gz,
      wx: group.position.x,
      wy: baseY + 0.55,
      wz: group.position.z,
      shakeTimer: 0,
      isSakura: type === 'sakura',
    });
  } else if (type === 'pine') {
    addContactShadow(group, assets, 0.72, 0.72, baseY + 0.007);
    nGroup.rotation.y = ((seed % 11) / 11) * Math.PI * 2;
    addBakeMesh(new THREE.DodecahedronGeometry(0.082, 0), '#8d837a', -0.16, 0.036, 0.09, 0, 0, 0, 1.25, 0.58, 1.0);
    addBakeMesh(new THREE.DodecahedronGeometry(0.068, 0), '#5ca352', 0.15, 0.032, -0.11, 0, 0.5, 0, 1.3, 0.55, 1.1);
    addGroundFern(0.04, 0.21, seed * 0.9, 0.9);

    // 错落 3 株松林树群（冷青绿内层 AO → 翠绿 → 暖黄绿树梢高光）
    const pineCluster = [
      {
        ox: -0.08,
        oz: -0.05,
        sc: 1.08,
        tiers: [
          { r: 0.28, h: 0.21, y: 0.28, hex: '#3e7b5c', rot: 0.12 },
          { r: 0.23, h: 0.20, y: 0.41, hex: '#4f9169', rot: 0.62 },
          { r: 0.17, h: 0.18, y: 0.53, hex: '#68aa75', rot: 1.12 },
          { r: 0.11, h: 0.15, y: 0.63, hex: '#8ac485', rot: 1.62 },
        ],
      },
      {
        ox: 0.17,
        oz: 0.10,
        sc: 0.78,
        tiers: [
          { r: 0.26, h: 0.20, y: 0.24, hex: '#468362', rot: 0.35 },
          { r: 0.20, h: 0.19, y: 0.37, hex: '#5c9c70', rot: 0.90 },
          { r: 0.13, h: 0.16, y: 0.48, hex: '#7eb97e', rot: 1.45 },
        ],
      },
      {
        ox: -0.14,
        oz: 0.18,
        sc: 0.56,
        tiers: [
          { r: 0.25, h: 0.19, y: 0.22, hex: '#518f6a', rot: 0.75 },
          { r: 0.19, h: 0.17, y: 0.34, hex: '#6ca877', rot: 1.25 },
          { r: 0.12, h: 0.15, y: 0.45, hex: '#92c88e', rot: 1.75 },
        ],
      },
    ];
    for (const pc of pineCluster) {
      const pineTrunkAo = {
        mode: 'trunk',
        shadowHex: '#42373f',
        highlightHex: '#8d6c4e',
        centerX: pc.ox,
        centerZ: pc.oz,
        centerY: 0.18 * pc.sc,
        spanY: 0.36 * pc.sc,
        maxR: 0.08 * pc.sc,
      };
      addBakeMesh(
        new THREE.CylinderGeometry(0.034 * pc.sc, 0.056 * pc.sc, 0.36 * pc.sc, 7),
        '#614335',
        pc.ox,
        0.18 * pc.sc,
        pc.oz,
        0,
        0,
        0,
        1,
        1,
        1,
        pineTrunkAo
      );
      const pineAo = {
        mode: 'pine',
        shadowHex: '#255d53',
        highlightHex: '#b2d984',
        centerX: pc.ox,
        centerZ: pc.oz,
        centerY: 0.44 * pc.sc,
        spanY: 0.54 * pc.sc,
        maxR: 0.30 * pc.sc,
      };
      for (const pt of pc.tiers) {
        addBakeMesh(
          new THREE.ConeGeometry(pt.r * pc.sc, pt.h * pc.sc, 7),
          pt.hex,
          pc.ox,
          pt.y * pc.sc,
          pc.oz,
          0,
          pt.rot,
          0,
          1,
          1,
          1,
          pineAo
        );
      }
    }
  } else {
    // 扁平水彩翠绿灌木丘（冷青绿底阴 AO → 暖黄绿受光顶）+ 贴地蕨类与乳白/浅金野花簇
    const bushAo = {
      mode: 'crown',
      shadowHex: '#316e5a',
      highlightHex: '#bfd982',
      centerY: 0.10,
      spanY: 0.22,
      maxR: 0.32,
    };
    const bushSpecs = [
      [-0.14, 0.11, 0.13, '#59945d'],
      [0.14, -0.10, 0.12, '#72ad6b'],
      [0.04, 0.16, 0.14, '#8ec278'],
      [-0.11, -0.14, 0.11, '#72ad6b'],
      [0.01, -0.01, 0.15, '#659f64'],
    ];
    for (const [bx, bz, r, hex] of bushSpecs) {
      addBakeMesh(new THREE.IcosahedronGeometry(r, 1), hex, bx, r * 0.58, bz, 0, bx * 3, 0, 1.24, 0.70, 1.14, bushAo);
    }
    addGroundFern(-0.24, -0.04, 0.5, 1.0);
    addGroundFern(0.22, 0.14, 2.3, 0.92);
    const flowerSpecs = [
      [-0.15, 0.14, 0.145, '#f5efe0'],
      [-0.08, 0.19, 0.12, '#ff8cb8'],
      [0.13, -0.09, 0.145, '#f2d36b'],
      [0.06, 0.18, 0.175, '#f5efe0'],
      [-0.12, -0.15, 0.135, '#ff8566'],
      [0.02, -0.02, 0.18, '#f2d36b'],
      [0.18, 0.05, 0.10, '#f5efe0'],
      [-0.02, -0.20, 0.11, '#78bdf5'],
    ];
    for (const [fx, fz, fy, fHex] of flowerSpecs) {
      addBakeMesh(new THREE.CylinderGeometry(0.006, 0.008, fy * 0.4, 4), '#4c8044', fx, fy * 0.7, fz);
      addBakeMesh(new THREE.SphereGeometry(0.027, 6, 5), fHex, fx, fy, fz, 0, 0, 0, 1.22, 0.58, 1.22);
    }
  }

  const mergedNature = _mbMergeToVertexColoredMesh(nGroup, assets.mat('treeVertexCol'));
  if (mergedNature) {
    mergedNature.castShadow = true;
    mergedNature.receiveShadow = true;
    mergedNature.userData = { interactType: 'sakura', gx, gz };
  }
  group.add(nGroup);
}
