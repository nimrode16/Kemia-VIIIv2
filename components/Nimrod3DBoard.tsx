'use client';

import { useEffect, useRef } from 'react';
import * as THREE from 'three';

interface PlayerPos {
  username: string;
  board_position: number;
  score: number;
}

export default function Nimrod3DBoard({
  players,
  totalTiles = 30,
  currentUsername,
}: {
  players: PlayerPos[];
  totalTiles?: number;
  currentUsername: string;
}) {
  const mountRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!mountRef.current) return;
    const width = mountRef.current.clientWidth;
    const height = 380;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0f172a');
    scene.fog = new THREE.FogExp2('#0f172a', 0.025);

    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 1000);
    camera.position.set(0, 18, 22);
    camera.lookAt(0, 0, 0);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    mountRef.current.innerHTML = '';
    mountRef.current.appendChild(renderer.domElement);

    const ambientLight = new THREE.AmbientLight(0xffffff, 0.7);
    scene.add(ambientLight);

    const dirLight = new THREE.DirectionalLight(0xffffff, 1.2);
    dirLight.position.set(10, 25, 15);
    dirLight.castShadow = true;
    scene.add(dirLight);

    const tileCoords: THREE.Vector3[] = [];
    const tileColors = [0x3b82f6, 0x10b981, 0xf59e0b, 0xec4899, 0x8b5cf6];

    for (let i = 0; i <= totalTiles; i++) {
      const angle = i * 0.42;
      const radius = 3.5 + i * 0.35;
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;
      const y = i * 0.08;
      tileCoords.push(new THREE.Vector3(x, y, z));

      const geometry = new THREE.CylinderGeometry(0.85, 0.95, 0.35, 24);
      const isFinish = i === totalTiles;
      const material = new THREE.MeshStandardMaterial({
        color: isFinish ? 0xffd700 : tileColors[i % tileColors.length],
        roughness: 0.3,
        metalness: 0.2,
      });
      const tile = new THREE.Mesh(geometry, material);
      tile.position.set(x, y, z);
      tile.receiveShadow = true;
      scene.add(tile);
    }

    players.forEach((p, idx) => {
      const posIdx = Math.min(p.board_position, totalTiles);
      const basePos = tileCoords[posIdx] || new THREE.Vector3(0, 0, 0);
      const offsetAngle = (idx * Math.PI * 2) / Math.max(1, players.length);
      const px = basePos.x + Math.cos(offsetAngle) * 0.35;
      const pz = basePos.z + Math.sin(offsetAngle) * 0.35;

      const isMe = p.username === currentUsername;
      const pawnGeo = new THREE.ConeGeometry(0.35, 1.1, 16);
      const pawnMat = new THREE.MeshStandardMaterial({
        color: isMe ? 0xef4444 : 0x38bdf8,
        emissive: isMe ? 0x7f1d1d : 0x000000,
      });
      const pawn = new THREE.Mesh(pawnGeo, pawnMat);
      pawn.position.set(px, basePos.y + 0.75, pz);
      pawn.castShadow = true;
      scene.add(pawn);

      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 64;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = isMe ? 'rgba(220, 38, 38, 0.85)' : 'rgba(15, 23, 42, 0.85)';
      ctx.roundRect(10, 10, 236, 44, 12);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 24px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`${p.username} (${posIdx})`, 128, 40);

      const texture = new THREE.CanvasTexture(canvas);
      const spriteMat = new THREE.SpriteMaterial({ map: texture });
      const sprite = new THREE.Sprite(spriteMat);
      sprite.position.set(px, basePos.y + 1.8, pz);
      sprite.scale.set(2.8, 0.7, 1);
      scene.add(sprite);
    });

    let frameId: number;
    let clock = 0;
    const animate = () => {
      frameId = requestAnimationFrame(animate);
      clock += 0.004;
      camera.position.x = Math.sin(clock) * 21;
      camera.position.z = Math.cos(clock) * 21;
      camera.lookAt(0, 1, 0);
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(frameId);
      renderer.dispose();
    };
  }, [players, totalTiles, currentUsername]);

  return (
    <div className="relative w-full rounded-xl overflow-hidden border border-slate-700 shadow-2xl">
      <div className="absolute top-3 left-3 z-10 bg-slate-900/80 backdrop-blur px-3 py-1 rounded-lg text-xs text-slate-300 border border-slate-700">
        3D Activity Pálya • Helyes válasz: <b>+3 mező</b> • Hint: <b>-1 mező</b>
      </div>
      <div ref={mountRef} className="w-full h-[380px]" />
    </div>
  );
}