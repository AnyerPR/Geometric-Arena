/**
 * Suite de verificación — Etapa 1 (Paso 1 vFinal++)
 * Valida la configuración y geometría compartida de la Estación Orbital «Aegis-Hex»:
 *  - Dimensiones exactas y constantes del piloto / reparación pasiva
 *  - Las 30 puertas interiores + 1 Escudo Magnético Sur (31 aberturas) y adyacencia de paredes
 *  - Ausencia de solapamientos entre las 9 instalaciones y los 11 corredores
 *  - Conectividad completa por grafo (BFS) y caminata física simulada por las 30 puertas
 *  - Colisión circular, deslizamiento por paredes (wall sliding) y esquinas
 *  - Paso por puertas abiertas vs bloqueo en puertas cerradas
 *  - Bloqueo del Escudo Magnético Sur para pilotos vs paso libre para naves
 *  - Exclusión rectangular exacta del casco exterior (4 caras + 4 esquinas)
 *  - Validación de las 8 bahías del Hangar, puntos de aparición y reparación pasiva (+1.5 %/s)
 */

import assert from 'node:assert/strict';
import {
  HANGAR_BAYS,
  HANGAR_SHIP_BOLLARD_Y,
  PASSIVE_BAY_REPAIR_PERCENT_PER_SEC,
  PILOT_RADIUS_PX,
  PILOT_WALK_SPEED_PX_PER_SEC,
  STATION_ALL_OPENINGS,
  STATION_CENTER_X,
  STATION_CENTER_Y,
  STATION_CORRIDORS,
  STATION_EXPANSION_PORTS,
  STATION_HEIGHT_PX,
  STATION_HULL_RECT,
  STATION_INTERIOR_DOORS,
  STATION_INTERIOR_WALLS,
  STATION_OUTER_WALLS,
  STATION_PILOT_CONFIG,
  STATION_ROOMS,
  STATION_SOUTH_MAGNETIC_SHIELD,
  STATION_WALLS,
  STATION_WIDTH_PX,
  StationSpaceId,
} from '../shared/config/SpaceStationConfig';
import {
  computePassiveBayRepairHp,
  doRectsOverlapStrictly,
  findNearestHangarBay,
  getAutoOpenedDoorIdsForPilots,
  isCircleExcludedFromStationHull,
  isPilotNearAssignedBay,
  isPointInsideRect,
  isPointInsideStationHull,
  isSegmentIntersectingStationHull,
  isShipInDisembarkRangeOfBay,
  isShipInsideHangar,
  repelCircleFromStationHull,
  resolvePilotStationCollisions,
  resolveShipStationCollisions,
  resolveStationRoomAtPosition,
  resolveStationSpaceAtPosition,
  signedDistanceToStationHull,
} from '../shared/math/StationCollisionMath';

let passedCount = 0;

function runTest(name: string, fn: () => void): void {
  fn();
  passedCount += 1;
  console.log(`  [PASS] ${name}`);
}

console.log('=== Etapa 1: Pruebas de configuración y geometría de Aegis-Hex ===');

// ---------------------------------------------------------------------------
// 1. Dimensiones, centro y constantes principales
// ---------------------------------------------------------------------------
runTest('1. Dimensiones exactas 2400x2200 centradas en (3200, 3200) y constantes vFinal++', () => {
  assert.equal(STATION_WIDTH_PX, 2400);
  assert.equal(STATION_HEIGHT_PX, 2200);
  assert.equal(STATION_CENTER_X, 3200);
  assert.equal(STATION_CENTER_Y, 3200);

  assert.deepEqual(STATION_HULL_RECT, {
    minX: 2000,
    maxX: 4400,
    minY: 2100,
    maxY: 4300,
  });
  assert.equal(STATION_HULL_RECT.maxX - STATION_HULL_RECT.minX, 2400);
  assert.equal(STATION_HULL_RECT.maxY - STATION_HULL_RECT.minY, 2200);

  assert.equal(PILOT_WALK_SPEED_PX_PER_SEC, 210);
  assert.equal(PILOT_RADIUS_PX, 16);
  assert.equal(PASSIVE_BAY_REPAIR_PERCENT_PER_SEC, 1.5);
  assert.equal(STATION_PILOT_CONFIG.walkSpeedPxPerSec, 210);
  assert.equal(STATION_PILOT_CONFIG.radiusPx, 16);
  assert.equal(STATION_PILOT_CONFIG.passiveBayRepairPercentPerSec, 1.5);
  assert.equal(STATION_EXPANSION_PORTS.length, 4);
});

// ---------------------------------------------------------------------------
// 2. Recuento y consistencia de las 30 puertas interiores + 1 Escudo Sur
// ---------------------------------------------------------------------------
runTest('2. Exactamente 30 puertas interiores (14 H + 16 V) + 1 Escudo Magnético Sur sin duplicados ni choques con muros', () => {
  assert.equal(STATION_INTERIOR_DOORS.length, 30);
  assert.equal(STATION_ALL_OPENINGS.length, 31);

  const horizontalCount = STATION_INTERIOR_DOORS.filter((d) => d.orientation === 'HORIZONTAL').length;
  const verticalCount = STATION_INTERIOR_DOORS.filter((d) => d.orientation === 'VERTICAL').length;
  assert.equal(horizontalCount, 14);
  assert.equal(verticalCount, 16);

  // IDs únicos en las 31 aberturas y en todos los muros
  const openingIds = new Set(STATION_ALL_OPENINGS.map((o) => o.id));
  assert.equal(openingIds.size, 31, 'Existen IDs de puertas duplicados');

  const wallIds = new Set(STATION_WALLS.map((w) => w.id));
  assert.equal(wallIds.size, STATION_WALLS.length, 'Existen IDs de muros duplicados');

  // Escudo Magnético Sur exacto
  assert.equal(STATION_SOUTH_MAGNETIC_SHIELD.id, 'D-SHIELD-SUR');
  assert.equal(STATION_SOUTH_MAGNETIC_SHIELD.openingStart, 2850);
  assert.equal(STATION_SOUTH_MAGNETIC_SHIELD.openingEnd, 3550);
  assert.equal(STATION_SOUTH_MAGNETIC_SHIELD.widthPx, 700);
  assert.equal(STATION_SOUTH_MAGNETIC_SHIELD.allowsShips, true);
  assert.equal(STATION_SOUTH_MAGNETIC_SHIELD.allowsPilots, false);
  assert.equal(STATION_SOUTH_MAGNETIC_SHIELD.allowsExteriorHostiles, false);

  // Ningún muro físico puede solaparse estrictamente con ninguna de las 31 aberturas
  for (const opening of STATION_ALL_OPENINGS) {
    assert.ok(opening.widthPx >= 120, `Puerta ${opening.id} demasiado estrecha: ${opening.widthPx}`);
    for (const wall of STATION_WALLS) {
      assert.equal(
        doRectsOverlapStrictly(opening.leafRect, wall.rect),
        false,
        `El muro ${wall.id} se solapa con la abertura de la puerta ${opening.id}`
      );
    }

    // Verificar que cada abertura tiene un segmento de muro colindante en ambos extremos
    const isH = opening.orientation === 'HORIZONTAL';
    const matchingWalls = STATION_WALLS.filter((w) => {
      if (w.orientation !== opening.orientation) return false;
      if (isH) {
        return (
          w.rect.minY <= opening.leafRect.minY + 1 &&
          w.rect.maxY >= opening.leafRect.maxY - 1
        );
      }
      return (
        w.rect.minX <= opening.leafRect.minX + 1 &&
        w.rect.maxX >= opening.leafRect.maxX - 1
      );
    });

    const hasStartJamb = matchingWalls.some((w) =>
      isH ? w.rect.maxX === opening.openingStart : w.rect.maxY === opening.openingStart
    );
    const hasEndJamb = matchingWalls.some((w) =>
      isH ? w.rect.minX === opening.openingEnd : w.rect.minY === opening.openingEnd
    );
    assert.ok(hasStartJamb, `Puerta ${opening.id} carece de segmento de pared en extremo inicial (${opening.openingStart})`);
    assert.ok(hasEndJamb, `Puerta ${opening.id} carece de segmento de pared en extremo final (${opening.openingEnd})`);
  }

  // Todos los muros están estrictamente contenidos dentro de STATION_HULL_RECT
  for (const wall of STATION_WALLS) {
    assert.ok(wall.rect.minX >= STATION_HULL_RECT.minX, `${wall.id} excede minX`);
    assert.ok(wall.rect.maxX <= STATION_HULL_RECT.maxX, `${wall.id} excede maxX`);
    assert.ok(wall.rect.minY >= STATION_HULL_RECT.minY, `${wall.id} excede minY`);
    assert.ok(wall.rect.maxY <= STATION_HULL_RECT.maxY, `${wall.id} excede maxY`);
  }
  assert.ok(STATION_OUTER_WALLS.length > 0 && STATION_INTERIOR_WALLS.length > 0);
});

// ---------------------------------------------------------------------------
// 3. Las 9 salas y 11 corredores sin solapamiento y contenidos en el casco
// ---------------------------------------------------------------------------
runTest('3. Las 9 instalaciones y 11 corredores no se solapan entre sí y están dentro del casco', () => {
  assert.equal(STATION_ROOMS.length, 9);
  assert.equal(STATION_CORRIDORS.length, 11);

  const allSpaces = [
    ...STATION_ROOMS.map((r) => ({ id: r.id, bounds: r.bounds })),
    ...STATION_CORRIDORS.map((c) => ({ id: c.id, bounds: c.bounds })),
  ];

  for (const space of allSpaces) {
    assert.ok(space.bounds.minX >= STATION_HULL_RECT.minX, `${space.id} fuera por izquierda`);
    assert.ok(space.bounds.maxX <= STATION_HULL_RECT.maxX, `${space.id} fuera por derecha`);
    assert.ok(space.bounds.minY >= STATION_HULL_RECT.minY, `${space.id} fuera por arriba`);
    assert.ok(space.bounds.maxY <= STATION_HULL_RECT.maxY, `${space.id} fuera por abajo`);
    assert.ok(space.bounds.maxX > space.bounds.minX && space.bounds.maxY > space.bounds.minY);
  }

  for (let i = 0; i < allSpaces.length; i++) {
    for (let j = i + 1; j < allSpaces.length; j++) {
      assert.equal(
        doRectsOverlapStrictly(allSpaces[i].bounds, allSpaces[j].bounds),
        false,
        `Solapamiento detectado entre ${allSpaces[i].id} y ${allSpaces[j].id}`
      );
    }
  }

  // Verificar resolución de sala en el centro de cada instalación
  for (const room of STATION_ROOMS) {
    assert.equal(resolveStationSpaceAtPosition(room.centerX, room.centerY), room.id);
    assert.equal(resolveStationRoomAtPosition(room.centerX, room.centerY), room.id);
  }
  assert.equal(resolveStationRoomAtPosition(1900, 3200), 'EXTERIOR');
  assert.equal(resolveStationRoomAtPosition(3200, 3200), 'CORRIDOR');
});

// ---------------------------------------------------------------------------
// 4. Conectividad del grafo completo (9 salas + 11 corredores)
// ---------------------------------------------------------------------------
runTest('4. Conectividad total de las 9 salas y 11 corredores (BFS + paso por Comunicaciones norte)', () => {
  const adj = new Map<StationSpaceId, Set<StationSpaceId>>();
  const addEdge = (a: StationSpaceId, b: StationSpaceId) => {
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a)!.add(b);
    adj.get(b)!.add(a);
  };

  // Aristas por las 30 puertas interiores
  for (const door of STATION_INTERIOR_DOORS) {
    addEdge(door.connects[0], door.connects[1]);
  }

  // Aristas por uniones abiertas entre corredores adyacentes sin pared entre ellos
  const openCorridorJunctions: Array<[StationSpaceId, StationSpaceId]> = [
    ['PERIMETER_NW', 'PERIMETER_WEST'],
    ['PERIMETER_NW', 'CENTRAL_WEST_GALLERY'],
    ['PERIMETER_NE', 'PERIMETER_EAST'],
    ['PERIMETER_NE', 'CENTRAL_EAST_GALLERY'],
    ['PERIMETER_WEST', 'CROSS_CORRIDOR_WEST'],
    ['PERIMETER_EAST', 'CROSS_CORRIDOR_EAST'],
    ['CENTRAL_WEST_GALLERY', 'CENTRAL_ROTUNDA'],
    ['CENTRAL_EAST_GALLERY', 'CENTRAL_ROTUNDA'],
    ['CROSS_CORRIDOR_WEST', 'CENTRAL_ROTUNDA'],
    ['CROSS_CORRIDOR_EAST', 'CENTRAL_ROTUNDA'],
    ['CENTRAL_ROTUNDA', 'CENTRAL_SOUTH_AVENUE'],
    ['CENTRAL_WEST_GALLERY', 'NORTH_VESTIBULE'],
    ['CENTRAL_EAST_GALLERY', 'NORTH_VESTIBULE'],
  ];
  for (const [a, b] of openCorridorJunctions) {
    addEdge(a, b);
  }

  // BFS desde HANGAR_MAIN
  const visited = new Set<StationSpaceId>(['HANGAR_MAIN']);
  const queue: StationSpaceId[] = ['HANGAR_MAIN'];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const next of adj.get(current) ?? []) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }

  for (const room of STATION_ROOMS) {
    assert.ok(visited.has(room.id), `La instalación ${room.id} no es alcanzable desde el Hangar`);
  }
  for (const corridor of STATION_CORRIDORS) {
    assert.ok(visited.has(corridor.id), `El corredor ${corridor.id} no es alcanzable desde el Hangar`);
  }

  // Verificar específicamente el tránsito norte: PERIMETER_NW <-> COMMUNICATIONS <-> PERIMETER_NE
  assert.ok(adj.get('PERIMETER_NW')?.has('COMMUNICATIONS'));
  assert.ok(adj.get('COMMUNICATIONS')?.has('PERIMETER_NE'));
});

// ---------------------------------------------------------------------------
// 5. Paso físico del piloto por TODAS las 30 puertas (abiertas vs cerradas)
// ---------------------------------------------------------------------------
runTest('5. Simulación física: piloto (r=16) cruza las 30 puertas abiertas y es bloqueado si están cerradas', () => {
  const allOpenIds = new Set(STATION_INTERIOR_DOORS.map((d) => d.id));
  const emptyOpenIds = new Set<string>();

  for (const door of STATION_INTERIOR_DOORS) {
    const offset = 50;
    const startX = door.orientation === 'HORIZONTAL' ? door.centerX : door.centerX - offset;
    const startY = door.orientation === 'HORIZONTAL' ? door.centerY - offset : door.centerY;
    const endX = door.orientation === 'HORIZONTAL' ? door.centerX : door.centerX + offset;
    const endY = door.orientation === 'HORIZONTAL' ? door.centerY + offset : door.centerY;

    // 5a. Con la puerta abierta -> cruza limpiamente sin colisión
    const openRes = resolvePilotStationCollisions(
      startX,
      startY,
      endX,
      endY,
      PILOT_RADIUS_PX,
      allOpenIds
    );
    assert.equal(
      openRes.collided,
      false,
      `El piloto colisionó al cruzar la puerta abierta ${door.id}`
    );
    assert.ok(Math.abs(openRes.x - endX) < 0.01 && Math.abs(openRes.y - endY) < 0.01);

    // 5b. Con la puerta cerrada -> es detenido antes de atravesar el plano de la pared
    const closedRes = resolvePilotStationCollisions(
      startX,
      startY,
      endX,
      endY,
      PILOT_RADIUS_PX,
      emptyOpenIds
    );
    assert.equal(
      closedRes.collided,
      true,
      `La puerta cerrada ${door.id} permitió el paso del piloto`
    );
    if (door.orientation === 'HORIZONTAL') {
      assert.ok(
        closedRes.y <= door.leafRect.minY - PILOT_RADIUS_PX + 0.1,
        `El piloto penetró la puerta cerrada horizontal ${door.id}: y=${closedRes.y}`
      );
    } else {
      assert.ok(
        closedRes.x <= door.leafRect.minX - PILOT_RADIUS_PX + 0.1,
        `El piloto penetró la puerta cerrada vertical ${door.id}: x=${closedRes.x}`
      );
    }

    // 5c. Proximidad automática abre la puerta al acercarse
    const autoOpen = getAutoOpenedDoorIdsForPilots([{ x: startX, y: startY }]);
    assert.ok(
      autoOpen.has(door.id),
      `getAutoOpenedDoorIdsForPilots no abrió ${door.id} a ${offset}px`
    );
  }
});

// ---------------------------------------------------------------------------
// 6. Colisión contra paredes, esquinas y deslizamiento suave (wall sliding)
// ---------------------------------------------------------------------------
runTest('6. Colisión contra paredes, deslizamiento diagonal (wall sliding) y esquinas', () => {
  // Deslizamiento diagonal contra el casco oeste interior (W-HULL-W: maxX = 2024)
  const startX = 2060;
  const startY = 2600;
  const vx = -148.5;
  const vy = 148.5;
  const slideRes = resolvePilotStationCollisions(
    startX,
    startY,
    startX - 80,
    startY + 80,
    PILOT_RADIUS_PX,
    new Set(),
    vx,
    vy
  );
  assert.equal(slideRes.collided, true);
  assert.ok(Math.abs(slideRes.x - (2024 + PILOT_RADIUS_PX)) < 0.01);
  assert.ok(
    Math.abs(slideRes.y - (startY + 80)) < 0.01,
    'El deslizamiento en Y debería mantenerse íntegro al rozar una pared vertical'
  );
  assert.ok(Math.abs(slideRes.vx) < 0.01, 'La componente normal vx debe anularse');
  assert.ok(Math.abs(slideRes.vy - vy) < 0.01, 'La componente tangencial vy debe conservarse');

  // Esquina cóncava: mamparo sellado EXP-SO (Y=4080, minY=4072) + casco oeste (maxX=2024)
  const cornerRes = resolvePilotStationCollisions(
    2080,
    4020,
    1980,
    4140,
    PILOT_RADIUS_PX,
    new Set()
  );
  assert.equal(cornerRes.collided, true);
  assert.ok(cornerRes.x >= 2024 + PILOT_RADIUS_PX - 0.05);
  assert.ok(cornerRes.y <= 4072 - PILOT_RADIUS_PX + 0.05);

  // Ruta diagonal completa A: (2430, 4070) -> (3920, 2500) por 3 puertas abiertas sin choques
  const routeA = [
    { x: 2430, y: 4070 },
    { x: 2480, y: 3820 },
    { x: 2480, y: 3555 }, // cruza D-ARS-S
    { x: 3200, y: 3555 }, // cruza D-ARS-E
    { x: 3200, y: 3220 }, // Rotonda Central
    { x: 3585, y: 3220 }, // hacia Galería Central-Este
    { x: 3585, y: 2500 }, // sube por Galería Central-Este
    { x: 3920, y: 2500 }, // cruza D-LAB-O al Laboratorio
  ];
  const allOpenIds = new Set(STATION_INTERIOR_DOORS.map((d) => d.id));
  for (let i = 0; i < routeA.length - 1; i++) {
    const a = routeA[i];
    const b = routeA[i + 1];
    const segRes = resolvePilotStationCollisions(
      a.x,
      a.y,
      b.x,
      b.y,
      PILOT_RADIUS_PX,
      allOpenIds
    );
    assert.equal(
      segRes.collided,
      false,
      `Tramo ${i} de la ruta diagonal A chocó en (${segRes.x.toFixed(1)}, ${segRes.y.toFixed(1)})`
    );
  }
});

// ---------------------------------------------------------------------------
// 7. Escudo Magnético Sur: bloquea pilotos a pie, permite paso libre a naves
// ---------------------------------------------------------------------------
runTest('7. Escudo Magnético Sur: bloquea piloto (r=16) y permite paso de naves (r=26 y r=37) a las 8 bahías', () => {
  const allOpenIds = new Set(STATION_INTERIOR_DOORS.map((d) => d.id));

  // Piloto intentando salir por el Escudo Magnético Sur -> bloqueado siempre
  const pilotExitRes = resolvePilotStationCollisions(
    3200,
    4220,
    3200,
    4380,
    PILOT_RADIUS_PX,
    allOpenIds,
    0,
    210
  );
  assert.equal(pilotExitRes.collided, true);
  assert.equal(pilotExitRes.hitShieldBarrier, true);
  assert.ok(
    pilotExitRes.y <= STATION_SOUTH_MAGNETIC_SHIELD.leafRect.minY - PILOT_RADIUS_PX + 0.05,
    `El piloto atravesó el escudo magnético sur: y=${pilotExitRes.y}`
  );
  assert.equal(pilotExitRes.vy, 0);

  // Naves de tamaño base (r=26) y evolución máxima Tier 4 (r=37) entrando por D-SHIELD-SUR
  for (const shipRadius of [26, 37]) {
    // Entrada desde el exterior (3200, 4450) hasta el centro de maniobra del Hangar (3200, 4050)
    const enterRes = resolveShipStationCollisions(
      3200,
      4450,
      3200,
      4050,
      shipRadius,
      0,
      -300
    );
    assert.equal(
      enterRes.collided,
      false,
      `Una nave (r=${shipRadius}) no pudo entrar por el Escudo Magnético Sur`
    );
    assert.equal(isShipInsideHangar(enterRes.x, enterRes.y), true);

    // Salida desde el Hangar hacia el espacio exterior
    const exitRes = resolveShipStationCollisions(
      3200,
      4050,
      3200,
      4450,
      shipRadius,
      0,
      300
    );
    assert.equal(exitRes.collided, false);

    // Navegación desde el carril central a cada una de las 8 bahías sin colisión
    for (const bay of HANGAR_BAYS) {
      const toRowRes = resolveShipStationCollisions(
        3200,
        4050,
        3200,
        bay.shipY,
        shipRadius
      );
      assert.equal(toRowRes.collided, false);

      const toBayRes = resolveShipStationCollisions(
        3200,
        bay.shipY,
        bay.shipX,
        bay.shipY,
        shipRadius
      );
      assert.equal(
        toBayRes.collided,
        false,
        `Nave (r=${shipRadius}) colisionó al entrar en la bahía ${bay.code}`
      );
      assert.equal(isShipInDisembarkRangeOfBay(bay.shipX, bay.shipY, bay.index), true);
    }

    // Bloqueo al intentar cruzar los bolardos norte del Hangar (Y = 3890) hacia zonas peatonales
    const northBlockRes = resolveShipStationCollisions(
      3200,
      4050,
      3200,
      3700,
      shipRadius,
      0,
      -300
    );
    assert.equal(northBlockRes.collided, true);
    assert.ok(northBlockRes.y >= HANGAR_SHIP_BOLLARD_Y + shipRadius - 0.05);

    // Bloqueo al intentar atravesar el casco exterior sólido oeste desde el espacio exterior
    const hullWestRes = resolveShipStationCollisions(
      1900,
      3200,
      2100,
      3200,
      shipRadius,
      300,
      0
    );
    assert.equal(hullWestRes.collided, true);
    assert.ok(hullWestRes.x <= STATION_HULL_RECT.minX - shipRadius + 0.05);
  }
});

// ---------------------------------------------------------------------------
// 8. Exclusión y repulsión rectangular exacta de entidades exteriores
// ---------------------------------------------------------------------------
runTest('8. Exclusión rectangular exacta del casco exterior (4 caras, 4 esquinas y segmentos)', () => {
  assert.equal(isPointInsideStationHull(3200, 3200), true);
  assert.equal(isPointInsideStationHull(2000, 2100), true);
  assert.equal(isPointInsideStationHull(1999, 2100), false);
  assert.equal(signedDistanceToStationHull(2000, 2100), 0);
  assert.equal(signedDistanceToStationHull(1970, 2100), 30);
  assert.ok(Math.abs(signedDistanceToStationHull(1970, 2060) - 50) < 0.001); // esquina NO (3-4-5)
  assert.ok(signedDistanceToStationHull(2100, 2200) < 0);

  // Enemigo frente al Escudo Magnético Sur: TAMBIÉN debe ser repelido fuera del casco
  const enemyAtShield = repelCircleFromStationHull({ x: 3200, y: 4290 }, 24, 10);
  assert.equal(enemyAtShield.clamped, true);
  assert.ok(enemyAtShield.position.y >= STATION_HULL_RECT.maxY + 34 - 0.01);
  assert.equal(enemyAtShield.outwardNormal.y, 1);

  // Enemigo rozando la esquina noreste (4400, 2100)
  const enemyCornerNE = repelCircleFromStationHull({ x: 4410, y: 2090 }, 30, 0);
  assert.equal(enemyCornerNE.clamped, true);
  assert.ok(
    Math.hypot(
      enemyCornerNE.position.x - STATION_HULL_RECT.maxX,
      enemyCornerNE.position.y - STATION_HULL_RECT.minY
    ) >= 29.99
  );
  assert.ok(enemyCornerNE.outwardNormal.x > 0 && enemyCornerNE.outwardNormal.y < 0);

  // Zona de exclusión de spawns de polígonos y enemigos
  assert.equal(isCircleExcludedFromStationHull(2000 - 50, 3200, 20, 95), true);
  assert.equal(isCircleExcludedFromStationHull(2000 - 150, 3200, 20, 95), false);

  // Segmento de proyectil exterior impactando vs pasando libremente
  assert.equal(isSegmentIntersectingStationHull(1900, 3200, 2100, 3200), true);
  assert.equal(isSegmentIntersectingStationHull(1900, 2000, 4500, 2000), false);
});

// ---------------------------------------------------------------------------
// 9. Las 8 bahías del Hangar, spawns de piloto, proximidad y reparación +1.5%/s
// ---------------------------------------------------------------------------
runTest('9. Las 8 bahías del Hangar, puntos de aparición sin choques y reparación pasiva +1.5 %/s', () => {
  assert.equal(HANGAR_BAYS.length, 8);

  const maxShipRadius = 37;
  for (let i = 0; i < HANGAR_BAYS.length; i++) {
    const bay = HANGAR_BAYS[i];
    assert.equal(bay.index, i);
    assert.equal(bay.code, `B-${i + 1}`);
    assert.equal(isPointInsideRect(bay.shipX, bay.shipY, STATION_HULL_RECT), true);
    assert.equal(isPointInsideRect(bay.pilotSpawnX, bay.pilotSpawnY, STATION_HULL_RECT), true);

    // El punto de aparición del piloto no choca con ninguna pared ni puerta cerrada
    const spawnCheck = resolvePilotStationCollisions(
      bay.pilotSpawnX,
      bay.pilotSpawnY,
      bay.pilotSpawnX,
      bay.pilotSpawnY,
      PILOT_RADIUS_PX,
      new Set()
    );
    assert.equal(
      spawnCheck.collided,
      false,
      `El punto de aparición del piloto en ${bay.code} choca con un muro/puerta`
    );

    // Margen seguro entre la nave más grande (r=37) y el piloto recién desembarcado (r=16)
    const shipToPilotGap =
      Math.hypot(bay.shipX - bay.pilotSpawnX, bay.shipY - bay.pilotSpawnY) -
      maxShipRadius -
      PILOT_RADIUS_PX;
    assert.ok(
      shipToPilotGap >= 42,
      `Margen insuficiente en ${bay.code}: ${shipToPilotGap.toFixed(1)} px`
    );

    // Proximidad para embarque desde el punto de aparición
    assert.equal(isPilotNearAssignedBay(bay.pilotSpawnX, bay.pilotSpawnY, bay.index), true);
    assert.equal(isPilotNearAssignedBay(3200, 2800, bay.index), false);

    // Búsqueda de bahía más cercana
    const nearest = findNearestHangarBay(bay.shipX + 5, bay.shipY - 5);
    assert.equal(nearest.bay.index, bay.index);

    // Ninguna bahía se superpone con otra
    for (let j = i + 1; j < HANGAR_BAYS.length; j++) {
      const other = HANGAR_BAYS[j];
      const distCenters = Math.hypot(bay.shipX - other.shipX, bay.shipY - other.shipY);
      assert.ok(
        distCenters >= bay.bayRadiusPx + other.bayRadiusPx + 50,
        `Bahías ${bay.code} y ${other.code} demasiado juntas: ${distCenters.toFixed(1)} px`
      );
    }
  }

  // Reparación pasiva: +1.5 %/s del HP máximo, sin exceder maxHp
  // 200 HP máx * 1.5%/s = 3 HP/s -> en 10 segundos desde 100 HP sube a 130 HP
  assert.equal(computePassiveBayRepairHp(100, 200, 10_000), 130);
  // Tope en maxHp
  assert.equal(computePassiveBayRepairHp(198, 200, 10_000), 200);
  // Delta 0 no altera la salud
  assert.equal(computePassiveBayRepairHp(125, 200, 0), 125);
});

console.log(`=== Etapa 1 completada: ${passedCount}/9 pruebas superadas con éxito ===`);
