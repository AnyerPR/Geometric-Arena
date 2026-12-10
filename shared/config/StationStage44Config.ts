/**
 * Configuración compartida de la Etapa 4.4 de la Estación Orbital «Aegis-Hex»:
 *  - A. LABORATORIO (`LABORATORY_CONSOLE`): Muestras científicas, análisis único, árbol de investigación en 5 categorías y proyectos cooperativos de sala.
 *  - B. COMUNICACIONES (`COMMUNICATIONS_CONSOLE`): Radar con alcance autoritativo (amenazas confirmadas vs señales desconocidas vs ocultas), escaneo de sectores y anomalías, alertas y mensajes tácticos predefinidos.
 *  - C. CENTRO DE OPERACIONES (`OPERATIONS_CONSOLE`): Mapa táctico, supervisión de las 9 instalaciones, misiones individuales y cooperativas, permisos de anfitrión e historial operativo.
 *
 * 100% libre de Phaser para ser utilizado tanto en el servidor autoritativo Colyseus como en el cliente.
 */

// ============================================================================
// A. LABORATORIO — MUESTRAS, ANÁLISIS, ÁRBOL DE INVESTIGACIÓN Y PROYECTOS COOP
// ============================================================================

export type LabSampleCategory = 'POLYGON' | 'ENEMY' | 'BOSS_DATA' | 'ANOMALY';

export type LabSampleStatus = 'UNCOLLECTED' | 'AVAILABLE' | 'ANALYZED';

export type LabSampleId =
  | 'SMP-POLY-SQUARE'
  | 'SMP-POLY-TRIANGLE'
  | 'SMP-POLY-PENTAGON'
  | 'SMP-ENM-SCOUT'
  | 'SMP-ENM-STRIKER'
  | 'SMP-ENM-BULWARK'
  | 'SMP-BOSS-OVERLORD'
  | 'SMP-BOSS-TEMPEST'
  | 'SMP-ANOM-FLUX'
  | 'SMP-ANOM-VOID';

export interface LabSampleSpec {
  readonly id: LabSampleId;
  readonly code: string;
  readonly name: string;
  readonly category: LabSampleCategory;
  readonly categoryLabel: string;
  readonly originLabel: string;
  readonly description: string;
  readonly unlockedByDefault: boolean;
  /** Coste opcional para sintetizar/extraer la muestra en banco de campo si no se ha obtenido aún en el exterior. */
  readonly fieldSynthesisCost: {
    readonly parts: number;
    readonly modules: number;
  };
  /** Recompensa única otorgada por el servidor al analizar la muestra por primera vez. */
  readonly analysisReward: {
    readonly parts: number;
    readonly modules: number;
    readonly discoveryTitle: string;
    readonly discoverySummary: string;
  };
  readonly accentColorHex: string;
}

export const STATION_LAB_SAMPLES_CATALOG: readonly LabSampleSpec[] = [
  // 1. Muestras de polígonos
  {
    id: 'SMP-POLY-SQUARE',
    code: 'SMP-P01',
    name: 'Fragmento Cristalino Cuadrático',
    category: 'POLYGON',
    categoryLabel: 'Muestra de Polígono',
    originLabel: 'Polígonos SQUARE · Sector Orbital Exterior',
    description:
      'Retícula mineral de baja entropía recuperada de estructuras cuadráticas. Base para calibrar matrices estructurales del Laboratorio.',
    unlockedByDefault: true,
    fieldSynthesisCost: { parts: 0, modules: 0 },
    analysisReward: {
      parts: 6,
      modules: 1,
      discoveryTitle: 'Estructura Reticular Cuadrática',
      discoverySummary:
        'Confirmada la densidad molecular del polígono base. Desbloquea síntesis de compuestos estructurales para chasis y mamparos.',
    },
    accentColorHex: '#38bdf8',
  },
  {
    id: 'SMP-POLY-TRIANGLE',
    code: 'SMP-P02',
    name: 'Prisma Vectorial Triangular',
    category: 'POLYGON',
    categoryLabel: 'Muestra de Polígono',
    originLabel: 'Polígonos TRIANGLE · Deriva Orbital Media',
    description:
      'Cristal de refracción cinética extraído de polígonos triangulares o sintetizado en cámara de resonancia.',
    unlockedByDefault: false,
    fieldSynthesisCost: { parts: 4, modules: 0 },
    analysisReward: {
      parts: 8,
      modules: 1,
      discoveryTitle: 'Refracción Vectorial de Fase',
      discoverySummary:
        'Los vértices triangulares canalizan pulsos direccionales con pérdida térmica mínima.',
    },
    accentColorHex: '#fbbf24',
  },
  {
    id: 'SMP-POLY-PENTAGON',
    code: 'SMP-P03',
    name: 'Núcleo Geométrico Pentagonal',
    category: 'POLYGON',
    categoryLabel: 'Muestra de Polígono',
    originLabel: 'Polígonos PENTAGON · Alta Densidad Energética',
    description:
      'Núcleo condensado de cinco ejes con elevada capacitancia armónica.',
    unlockedByDefault: false,
    fieldSynthesisCost: { parts: 6, modules: 1 },
    analysisReward: {
      parts: 10,
      modules: 2,
      discoveryTitle: 'Capacitancia Armónica Pentagonal',
      discoverySummary:
        'Establecida la curva de almacenamiento energético para futuros condensadores orbitales.',
    },
    accentColorHex: '#a78bfa',
  },

  // 2. Muestras de enemigos
  {
    id: 'SMP-ENM-SCOUT',
    code: 'SMP-E01',
    name: 'Telemetría de Centinela Explorador',
    category: 'ENEMY',
    categoryLabel: 'Muestra de Enemigo',
    originLabel: 'Unidad Hostil SENTINEL_SCOUT · Perímetro Aegis',
    description:
      'Módulo sensor recuperado de patrullas hostiles ligeras que orbitan alrededor de la estación.',
    unlockedByDefault: false,
    fieldSynthesisCost: { parts: 5, modules: 0 },
    analysisReward: {
      parts: 8,
      modules: 1,
      discoveryTitle: 'Patrón de Patrulla Centinela',
      discoverySummary:
        'Decodificadas las frecuencias de barrido corto empleadas por exploradores hostiles.',
    },
    accentColorHex: '#34d399',
  },
  {
    id: 'SMP-ENM-STRIKER',
    code: 'SMP-E02',
    name: 'Condensador de Asaltante Vectorial',
    category: 'ENEMY',
    categoryLabel: 'Muestra de Enemigo',
    originLabel: 'Unidades de Asalto Hostiles · Sector Exterior',
    description:
      'Cámara de descarga rápida procedente de tanques hostiles de intercepción.',
    unlockedByDefault: false,
    fieldSynthesisCost: { parts: 7, modules: 1 },
    analysisReward: {
      parts: 10,
      modules: 2,
      discoveryTitle: 'Ciclo de Descarga de Asalto',
      discoverySummary:
        'Identificados los picos térmicos previos al disparo en unidades de ataque hostiles.',
    },
    accentColorHex: '#f97316',
  },
  {
    id: 'SMP-ENM-BULWARK',
    code: 'SMP-E03',
    name: 'Aleación de Blindaje Bastión',
    category: 'ENEMY',
    categoryLabel: 'Muestra de Enemigo',
    originLabel: 'Unidades Acorazadas Hostiles · Zona Profunda',
    description:
      'Lámina compuesta de alta resistencia extraída de unidades pesadas enemigas.',
    unlockedByDefault: false,
    fieldSynthesisCost: { parts: 8, modules: 1 },
    analysisReward: {
      parts: 12,
      modules: 2,
      discoveryTitle: 'Laminado Balístico Compuesto',
      discoverySummary:
        'Documentada la estructura multicapa para futuros refuerzos de mamparos y blindaje.',
    },
    accentColorHex: '#f43f5e',
  },

  // 3. Datos de jefes
  {
    id: 'SMP-BOSS-OVERLORD',
    code: 'SMP-B01',
    name: 'Matriz Cognitiva de Soberano Hexagonal',
    category: 'BOSS_DATA',
    categoryLabel: 'Datos de Jefe',
    originLabel: 'Archivo Táctico de Jefe · Soberano Hexagonal',
    description:
      'Registro encriptado de telemetría de mando perteneciente a entidades jefe de clase Soberano.',
    unlockedByDefault: false,
    fieldSynthesisCost: { parts: 10, modules: 2 },
    analysisReward: {
      parts: 14,
      modules: 3,
      discoveryTitle: 'Heurística de Mando Hexagonal',
      discoverySummary:
        'Descifrada la secuencia de sincronización de fase empleada por amenazas de clase Jefe.',
    },
    accentColorHex: '#e879f9',
  },
  {
    id: 'SMP-BOSS-TEMPEST',
    code: 'SMP-B02',
    name: 'Firma Energética de Tempestad Orbital',
    category: 'BOSS_DATA',
    categoryLabel: 'Datos de Jefe',
    originLabel: 'Archivo Táctico de Jefe · Tempestad Orbital',
    description:
      'Espectro electromagnético de alta energía capturado durante descargas de artillería pesada.',
    unlockedByDefault: false,
    fieldSynthesisCost: { parts: 12, modules: 2 },
    analysisReward: {
      parts: 16,
      modules: 3,
      discoveryTitle: 'Resonancia de Pulso Devastador',
      discoverySummary:
        'Aislados los armónicos precursores de ataques de área de gran escala.',
    },
    accentColorHex: '#c084fc',
  },

  // 4. Registros de anomalías y descubrimientos
  {
    id: 'SMP-ANOM-FLUX',
    code: 'SMP-A01',
    name: 'Fluctuación Magnética del Escudo Sur',
    category: 'ANOMALY',
    categoryLabel: 'Registro de Anomalía',
    originLabel: 'Sensores de D-SHIELD-SUR y Sala de Comunicaciones',
    description:
      'Trazas de interferencia subespacial registradas en el borde del Escudo Magnético Sur de Aegis-Hex.',
    unlockedByDefault: true,
    fieldSynthesisCost: { parts: 0, modules: 0 },
    analysisReward: {
      parts: 6,
      modules: 1,
      discoveryTitle: 'Armónico de Contención Magnética',
      discoverySummary:
        'Registrado el patrón de oscilación de la barrera sur ante tráfico de naves y partículas exteriores.',
    },
    accentColorHex: '#22d3ee',
  },
  {
    id: 'SMP-ANOM-VOID',
    code: 'SMP-A02',
    name: 'Eco Subespacial del Sector Profundo',
    category: 'ANOMALY',
    categoryLabel: 'Registro de Anomalía',
    originLabel: 'Sondeo de Anomalías en Comunicaciones',
    description:
      'Paquete de ondas gravitacionales residuales captado más allá del perímetro orbital de 6400×6400.',
    unlockedByDefault: false,
    fieldSynthesisCost: { parts: 6, modules: 1 },
    analysisReward: {
      parts: 10,
      modules: 2,
      discoveryTitle: 'Cartografía de Eco Subespacial',
      discoverySummary:
        'Determinado el vector de propagación de anomalías en los cuadrantes exteriores de Aegis-Hex.',
    },
    accentColorHex: '#38bdf8',
  },
];

export const DEFAULT_AVAILABLE_LAB_SAMPLE_IDS: readonly LabSampleId[] =
  STATION_LAB_SAMPLES_CATALOG.filter((s) => s.unlockedByDefault).map((s) => s.id);

export type ResearchCategory =
  | 'SHIP_TECH'
  | 'MEDICAL_TECH'
  | 'WEAPONRY'
  | 'DEFENSE_SECURITY'
  | 'SPACE_EXPLORATION';

export type ResearchNodeStatus = 'LOCKED' | 'AVAILABLE' | 'IN_PROGRESS' | 'COMPLETED';

export type ResearchNodeId =
  | 'RES-SHIP-HULL-MATRIX'
  | 'RES-SHIP-VECTOR-CAPACITOR'
  | 'RES-MED-CELLULAR-REGEN'
  | 'RES-MED-CRYO-PROTOCOL'
  | 'RES-WPN-PHASE-FOCUSER'
  | 'RES-WPN-BALLISTIC-CORE'
  | 'RES-DEF-BULKHEAD-GRID'
  | 'RES-DEF-TURRET-OPTICS'
  | 'RES-EXP-DEEP-RADAR'
  | 'RES-EXP-ANOMALY-DECODER';

export interface ResearchNodeSpec {
  readonly id: ResearchNodeId;
  readonly code: string;
  readonly category: ResearchCategory;
  readonly categoryLabel: string;
  readonly name: string;
  readonly subtitle: string;
  readonly description: string;
  readonly requiredAnalyzedSampleIds: readonly LabSampleId[];
  readonly prerequisiteResearchIds: readonly ResearchNodeId[];
  readonly cost: {
    readonly parts: number;
    readonly modules: number;
  };
  /** Duración de investigación en segundos (también completables por avance en Laboratorio). */
  readonly durationSec: number;
  readonly rewardKind: 'BLUEPRINT_UNLOCK' | 'TACTICAL_INTEL' | 'FUTURE_PREPARED_OPTION';
  readonly rewardTitle: string;
  readonly rewardSummary: string;
  /**
   * Indica explícitamente si altera estadísticas reales de combate actual (`false`)
   * o si desbloquea planos/telemetría/opciones preparadas verificables en estación.
   */
  readonly grantsCombatStatBonusNow: false;
  readonly operationalScopeLabel: string;
  readonly accentColorHex: string;
}

export const STATION_RESEARCH_CATEGORIES: readonly {
  readonly id: ResearchCategory;
  readonly name: string;
  readonly shortLabel: string;
  readonly accentColorHex: string;
}[] = [
  {
    id: 'SHIP_TECH',
    name: 'Tecnología de Naves',
    shortLabel: 'NAVES',
    accentColorHex: '#38bdf8',
  },
  {
    id: 'MEDICAL_TECH',
    name: 'Tecnología Médica',
    shortLabel: 'MÉDICA',
    accentColorHex: '#34d399',
  },
  {
    id: 'WEAPONRY',
    name: 'Armamento',
    shortLabel: 'ARMAMENTO',
    accentColorHex: '#f59e0b',
  },
  {
    id: 'DEFENSE_SECURITY',
    name: 'Defensa y Seguridad',
    shortLabel: 'DEFENSA',
    accentColorHex: '#f43f5e',
  },
  {
    id: 'SPACE_EXPLORATION',
    name: 'Exploración Espacial',
    shortLabel: 'EXPLORACIÓN',
    accentColorHex: '#a78bfa',
  },
];

export const STATION_RESEARCH_NODES_CATALOG: readonly ResearchNodeSpec[] = [
  // a. Tecnología de naves
  {
    id: 'RES-SHIP-HULL-MATRIX',
    code: 'INV-NAV-01',
    category: 'SHIP_TECH',
    categoryLabel: 'Tecnología de Naves',
    name: 'Matriz Reticular de Casco Orbital',
    subtitle: 'Plano estructural de bahías B-1..B-8',
    description:
      'Analiza la retícula cristalina cuadrática para documentar planos de fatiga estructural en los chasis atracados en el Hangar.',
    requiredAnalyzedSampleIds: ['SMP-POLY-SQUARE'],
    prerequisiteResearchIds: [],
    cost: { parts: 8, modules: 1 },
    durationSec: 4,
    rewardKind: 'BLUEPRINT_UNLOCK',
    rewardTitle: 'Plano Desbloqueado: Telemetría Laminar de Chasis Mk-II',
    rewardSummary:
      'Habilita el dossier técnico de integridad laminar en Laboratorio y Operaciones (plano preparado para futuras mejoras de chasis; no altera estadísticas de combate actuales).',
    grantsCombatStatBonusNow: false,
    operationalScopeLabel: 'PLANO DESBLOQUEADO · PREPARADO PARA FUTURAS ETAPAS',
    accentColorHex: '#38bdf8',
  },
  {
    id: 'RES-SHIP-VECTOR-CAPACITOR',
    code: 'INV-NAV-02',
    category: 'SHIP_TECH',
    categoryLabel: 'Tecnología de Naves',
    name: 'Condensador de Vector Inercial',
    subtitle: 'Optimización teórica de flujo de propulsión',
    description:
      'Combina geometría triangular con telemetría de casco para diseñar esquemas avanzados de propulsión orbital.',
    requiredAnalyzedSampleIds: ['SMP-POLY-TRIANGLE'],
    prerequisiteResearchIds: ['RES-SHIP-HULL-MATRIX'],
    cost: { parts: 12, modules: 2 },
    durationSec: 5,
    rewardKind: 'FUTURE_PREPARED_OPTION',
    rewardTitle: 'Plano Desbloqueado: Inyector Vectorial de Fase',
    rewardSummary:
      'Registra la especificación de propulsión avanzada en el archivo de ingeniería (opción preparada sin modificar velocidades reales de combate).',
    grantsCombatStatBonusNow: false,
    operationalScopeLabel: 'ESPECIFICACIÓN PREPARADA · SIN VENTAJAS DE COMBATE FICTICIAS',
    accentColorHex: '#38bdf8',
  },

  // b. Tecnología médica
  {
    id: 'RES-MED-CELLULAR-REGEN',
    code: 'INV-MED-01',
    category: 'MEDICAL_TECH',
    categoryLabel: 'Tecnología Médica',
    name: 'Biosíntesis de Regeneración Tisular',
    subtitle: 'Protocolo clínico para cápsulas MED-1..MED-4',
    description:
      'Estudia las fluctuaciones magnéticas para documentar protocolos de bioestabilización en la Enfermería.',
    requiredAnalyzedSampleIds: ['SMP-ANOM-FLUX'],
    prerequisiteResearchIds: [],
    cost: { parts: 8, modules: 1 },
    durationSec: 4,
    rewardKind: 'TACTICAL_INTEL',
    rewardTitle: 'Informe Clínico: Dosificación Biométrica Aegis',
    rewardSummary:
      'Añade telemetría avanzada de triaje al archivo médico y al Centro de Operaciones (sin alterar los valores de salud en combate).',
    grantsCombatStatBonusNow: false,
    operationalScopeLabel: 'DOSSIER CLÍNICO OPERATIVO · SIN ALTERAR BALANCE DE COMBATE',
    accentColorHex: '#34d399',
  },
  {
    id: 'RES-MED-CRYO-PROTOCOL',
    code: 'INV-MED-02',
    category: 'MEDICAL_TECH',
    categoryLabel: 'Tecnología Médica',
    name: 'Estabilización Crio-Neuronal de Emergencia',
    subtitle: 'Preparación para recuperación de pilotos en incursiones',
    description:
      'Integra núcleos pentagonales con protocolos clínicos para futuras fases de reanimación de pilotos a pie.',
    requiredAnalyzedSampleIds: ['SMP-POLY-PENTAGON'],
    prerequisiteResearchIds: ['RES-MED-CELLULAR-REGEN'],
    cost: { parts: 12, modules: 2 },
    durationSec: 5,
    rewardKind: 'FUTURE_PREPARED_OPTION',
    rewardTitle: 'Protocolo Preparado: Red Crio-Quirúrgica de Estación',
    rewardSummary:
      'Certifica la infraestructura médica de emergencia para futuras etapas de combate interior.',
    grantsCombatStatBonusNow: false,
    operationalScopeLabel: 'INFRAESTRUCTURA PREPARADA · FUTURAS ETAPAS',
    accentColorHex: '#34d399',
  },

  // c. Armamento
  {
    id: 'RES-WPN-PHASE-FOCUSER',
    code: 'INV-ARM-01',
    category: 'WEAPONRY',
    categoryLabel: 'Armamento',
    name: 'Focalizador de Pulsos Armónicos',
    subtitle: 'Esquema balístico para banco del Arsenal',
    description:
      'Utiliza hallazgos de fragmentos cristalinos para documentar tolerancias térmicas de armamento personal y orbital.',
    requiredAnalyzedSampleIds: ['SMP-POLY-SQUARE'],
    prerequisiteResearchIds: [],
    cost: { parts: 9, modules: 1 },
    durationSec: 4,
    rewardKind: 'BLUEPRINT_UNLOCK',
    rewardTitle: 'Plano Desbloqueado: Colimador de Pulso Mk-II',
    rewardSummary:
      'Desbloquea el plano técnico en el registro del Laboratorio y Arsenal (opción preparada sin conceder daño adicional en combate real).',
    grantsCombatStatBonusNow: false,
    operationalScopeLabel: 'PLANO BALÍSTICO PREPARADO · 0 IMPACTO EN DAÑO REAL',
    accentColorHex: '#f59e0b',
  },
  {
    id: 'RES-WPN-BALLISTIC-CORE',
    code: 'INV-ARM-02',
    category: 'WEAPONRY',
    categoryLabel: 'Armamento',
    name: 'Núcleo de Descarga de Alta Densidad',
    subtitle: 'Análisis de condensadores hostiles',
    description:
      'Examina condensadores de unidades de asalto y datos de jefes para proyectar futuros módulos de artillería.',
    requiredAnalyzedSampleIds: ['SMP-ENM-STRIKER'],
    prerequisiteResearchIds: ['RES-WPN-PHASE-FOCUSER'],
    cost: { parts: 14, modules: 2 },
    durationSec: 5,
    rewardKind: 'FUTURE_PREPARED_OPTION',
    rewardTitle: 'Plano Desbloqueado: Cámara de Compresión Gauss',
    rewardSummary:
      'Almacena los parámetros de artillería pesada para futuras expansiones (EXP-NO) sin alterar armas actuales.',
    grantsCombatStatBonusNow: false,
    operationalScopeLabel: 'PLANO FUTURO EXP-NO · SIN EFECTO EN COMBATE ACTUAL',
    accentColorHex: '#f59e0b',
  },

  // d. Defensa y seguridad
  {
    id: 'RES-DEF-BULKHEAD-GRID',
    code: 'INV-DEF-01',
    category: 'DEFENSE_SECURITY',
    categoryLabel: 'Defensa y Seguridad',
    name: 'Malla de Refuerzo para Mamparos Interiores',
    subtitle: 'Integración con las 30 compuertas de Seguridad',
    description:
      'Combina datos de fluctuación magnética y estructura cristalina para optimizar la supervisión de esclusas y corredores.',
    requiredAnalyzedSampleIds: ['SMP-POLY-SQUARE', 'SMP-ANOM-FLUX'],
    prerequisiteResearchIds: [],
    cost: { parts: 8, modules: 1 },
    durationSec: 4,
    rewardKind: 'TACTICAL_INTEL',
    rewardTitle: 'Directiva Desbloqueada: Diagnóstico Estructural de Esclusas',
    rewardSummary:
      'Habilita métricas detalladas de sellado en Seguridad y Centro de Operaciones sin bloquear rutas de evacuación.',
    grantsCombatStatBonusNow: false,
    operationalScopeLabel: 'TELEMETRÍA ACTIVA EN OPERACIONES · RUTA SEGURA GARANTIZADA',
    accentColorHex: '#f43f5e',
  },
  {
    id: 'RES-DEF-TURRET-OPTICS',
    code: 'INV-DEF-02',
    category: 'DEFENSE_SECURITY',
    categoryLabel: 'Defensa y Seguridad',
    name: 'Óptica Predictiva de Torretas Interiores',
    subtitle: 'Preparación de red TUR-1..TUR-4',
    description:
      'Aplica telemetría de exploradores hostiles para calibrar los sensores pasivos de las 4 torretas interiores.',
    requiredAnalyzedSampleIds: ['SMP-ENM-SCOUT'],
    prerequisiteResearchIds: ['RES-DEF-BULKHEAD-GRID'],
    cost: { parts: 12, modules: 2 },
    durationSec: 5,
    rewardKind: 'FUTURE_PREPARED_OPTION',
    rewardTitle: 'Plano Desbloqueado: Algoritmo de Seguimiento Interior',
    rewardSummary:
      'Prepara la matriz de puntería para futuras invasiones interiores (las torretas continúan en modo infraestructura preparada).',
    grantsCombatStatBonusNow: false,
    operationalScopeLabel: 'INFRAESTRUCTURA PREPARADA · FUTURAS INVASIONES',
    accentColorHex: '#f43f5e',
  },

  // e. Exploración espacial
  {
    id: 'RES-EXP-DEEP-RADAR',
    code: 'INV-EXP-01',
    category: 'SPACE_EXPLORATION',
    categoryLabel: 'Exploración Espacial',
    name: 'Algoritmo de Filtrado de Ecos Orbitales',
    subtitle: 'Correlación entre Laboratorio y Comunicaciones',
    description:
      'Filtra el ruido magnético del Escudo Sur para clasificar con mayor claridad las firmas detectadas por Comunicaciones.',
    requiredAnalyzedSampleIds: ['SMP-ANOM-FLUX'],
    prerequisiteResearchIds: [],
    cost: { parts: 8, modules: 1 },
    durationSec: 4,
    rewardKind: 'TACTICAL_INTEL',
    rewardTitle: 'Cartografía Desbloqueada: Índice de Firmas Orbitales',
    rewardSummary:
      'Enriquece la ficha técnica de amenazas y anomalías en Comunicaciones y Centro de Operaciones.',
    grantsCombatStatBonusNow: false,
    operationalScopeLabel: 'INTELIGENCIA TÁCTICA ACTIVA EN TERMINALES',
    accentColorHex: '#a78bfa',
  },
  {
    id: 'RES-EXP-ANOMALY-DECODER',
    code: 'INV-EXP-02',
    category: 'SPACE_EXPLORATION',
    categoryLabel: 'Exploración Espacial',
    name: 'Decodificador de Anomalías Subespaciales',
    subtitle: 'Análisis de ecos del sector profundo',
    description:
      'Cruza registros de anomalías de vacío con firmas de jefes para cartografiar fenómenos más allá de Aegis-Hex.',
    requiredAnalyzedSampleIds: ['SMP-ANOM-VOID'],
    prerequisiteResearchIds: ['RES-EXP-DEEP-RADAR'],
    cost: { parts: 12, modules: 2 },
    durationSec: 5,
    rewardKind: 'FUTURE_PREPARED_OPTION',
    rewardTitle: 'Archivo Desbloqueado: Atlas de Anomalías de Sector Profundo',
    rewardSummary:
      'Completa el registro cartográfico de largo alcance para futuras expediciones cooperativas.',
    grantsCombatStatBonusNow: false,
    operationalScopeLabel: 'ARCHIVO CARTOGRÁFICO PREPARADO · FUTURAS EXPEDICIONES',
    accentColorHex: '#a78bfa',
  },
];

export type CoopResearchProjectId =
  | 'COOP-PROJ-SHIELD-HARMONICS'
  | 'COOP-PROJ-DEEP-ARRAY'
  | 'COOP-PROJ-BIO-ARCHIVE';

export interface CoopResearchProjectSpec {
  readonly id: CoopResearchProjectId;
  readonly code: string;
  readonly name: string;
  readonly categoryLabel: string;
  readonly description: string;
  readonly requiredSteps: number;
  readonly stepContributionCost: {
    readonly parts: number;
    readonly modules: number;
  };
  readonly completionUnlockTitle: string;
  readonly completionSummary: string;
  readonly grantsCombatStatBonusNow: false;
  readonly accentColorHex: string;
}

export const STATION_COOP_PROJECTS_CATALOG: readonly CoopResearchProjectSpec[] = [
  {
    id: 'COOP-PROJ-SHIELD-HARMONICS',
    code: 'COOP-LAB-01',
    name: 'Sincronización Armónica del Escudo Magnético Sur',
    categoryLabel: 'Proyecto Cooperativo · Defensa y Energía',
    description:
      'Proyecto compartido de sala para documentar la resonancia multi-frecuencia de D-SHIELD-SUR mediante aportaciones de la tripulación.',
    requiredSteps: 3,
    stepContributionCost: { parts: 8, modules: 1 },
    completionUnlockTitle: 'Esquema Cooperativo: Matriz Armónica Sur Aegis',
    completionSummary:
      'Proyecto de sala completado. El informe técnico queda disponible en Laboratorio y Centro de Operaciones para toda la tripulación.',
    grantsCombatStatBonusNow: false,
    accentColorHex: '#38bdf8',
  },
  {
    id: 'COOP-PROJ-DEEP-ARRAY',
    code: 'COOP-LAB-02',
    name: 'Red interferométrica de Sondeo Orbital',
    categoryLabel: 'Proyecto Cooperativo · Exploración y Comunicaciones',
    description:
      'Integra los sensores de Comunicaciones y el banco del Laboratorio en una matriz compartida por todos los pilotos de la sala.',
    requiredSteps: 3,
    stepContributionCost: { parts: 10, modules: 2 },
    completionUnlockTitle: 'Esquema Cooperativo: Telemetría Interferométrica Unificada',
    completionSummary:
      'Proyecto de sala completado. Habilita el registro conjunto de correlación de señales en Comunicaciones y Operaciones.',
    grantsCombatStatBonusNow: false,
    accentColorHex: '#a78bfa',
  },
  {
    id: 'COOP-PROJ-BIO-ARCHIVE',
    code: 'COOP-LAB-03',
    name: 'Archivo Biométrico y Estructural de Flota',
    categoryLabel: 'Proyecto Cooperativo · Medicina e Ingeniería',
    description:
      'Unifica los historiales de Enfermería, Taller y Laboratorio en un banco de datos compartido de preparación operativa.',
    requiredSteps: 2,
    stepContributionCost: { parts: 8, modules: 2 },
    completionUnlockTitle: 'Esquema Cooperativo: Protocolo Integral de Tripulación',
    completionSummary:
      'Proyecto de sala completado. Certifica los estándares de respaldo médico y estructural de la estación.',
    grantsCombatStatBonusNow: false,
    accentColorHex: '#34d399',
  },
];

export interface LabDiscoveryLogEntry {
  readonly id: string;
  readonly timestampMs: number;
  readonly actorName: string;
  readonly kind: 'SAMPLE_ANALYSIS' | 'RESEARCH_COMPLETED' | 'COOP_PROJECT';
  readonly targetId: string;
  readonly title: string;
  readonly summary: string;
}

// ============================================================================
// B. COMUNICACIONES — RADAR, ESCANEO, ALERTAS Y MENSAJES TÁCTICOS
// ============================================================================

export type StationScanSectorId =
  | 'SECTOR_NORTH'
  | 'SECTOR_EAST'
  | 'SECTOR_SOUTH'
  | 'SECTOR_WEST'
  | 'SECTOR_STATION_INTERIOR';

export interface StationScanSectorSpec {
  readonly id: StationScanSectorId;
  readonly code: string;
  readonly name: string;
  readonly boundsSummary: string;
  readonly description: string;
  readonly accentColorHex: string;
}

export const STATION_SCAN_SECTORS_CATALOG: readonly StationScanSectorSpec[] = [
  {
    id: 'SECTOR_NORTH',
    code: 'SEC-N',
    name: 'Cuadrante Orbital Norte',
    boundsSummary: 'Y < 2600 · Vector de Aproximación Superior',
    description:
      'Barrido activo sobre el arco norte exterior frente al ventanal blindado de Comunicaciones.',
    accentColorHex: '#38bdf8',
  },
  {
    id: 'SECTOR_EAST',
    code: 'SEC-E',
    name: 'Cuadrante Orbital Este',
    boundsSummary: 'X > 3800 · Flanco de Laboratorio, Enfermería y Taller',
    description:
      'Sondeo de amenazas y racimos geométricos en el flanco oriental de Aegis-Hex.',
    accentColorHex: '#a78bfa',
  },
  {
    id: 'SECTOR_SOUTH',
    code: 'SEC-S',
    name: 'Cuadrante Orbital Sur · Acceso Hangar',
    boundsSummary: 'Y > 3800 · Corredor de Aproximación al Escudo Sur',
    description:
      'Vigilancia prioritaria del corredor de entrada y salida de naves frente a D-SHIELD-SUR.',
    accentColorHex: '#f59e0b',
  },
  {
    id: 'SECTOR_WEST',
    code: 'SEC-O',
    name: 'Cuadrante Orbital Oeste',
    boundsSummary: 'X < 2600 · Flanco de Reactor, Seguridad y Arsenal',
    description:
      'Detección temprana de hostiles próximos al ala occidental de la estación.',
    accentColorHex: '#f43f5e',
  },
  {
    id: 'SECTOR_STATION_INTERIOR',
    code: 'SEC-INT',
    name: 'Perímetro Interior Aegis-Hex',
    boundsSummary: 'X: 2000..4400 · Y: 2100..4300 (9 Instalaciones)',
    description:
      'Verificación de integridad interna, estado de compuertas y posición de pilotos a pie.',
    accentColorHex: '#34d399',
  },
];

export type StationAnomalySignalId =
  | 'ANOM-SOUTH-SHIELD'
  | 'ANOM-DEEP-ECHO'
  | 'ANOM-POLYGON-CLUSTER';

export interface StationAnomalySignalSpec {
  readonly id: StationAnomalySignalId;
  readonly code: string;
  readonly name: string;
  readonly sectorId: StationScanSectorId;
  readonly frequencyLabel: string;
  readonly description: string;
  readonly unlockedSampleId: LabSampleId;
  readonly accentColorHex: string;
}

export const STATION_ANOMALY_SIGNALS_CATALOG: readonly StationAnomalySignalSpec[] = [
  {
    id: 'ANOM-SOUTH-SHIELD',
    code: 'SIG-A01',
    name: 'Oscilación de Fase en Escudo Magnético Sur',
    sectorId: 'SECTOR_SOUTH',
    frequencyLabel: '142.8 MHz · Armónico Magnético',
    description:
      'Registra micro-fluctuaciones en la barrera D-SHIELD-SUR y transfiere telemetría al Laboratorio.',
    unlockedSampleId: 'SMP-ANOM-FLUX',
    accentColorHex: '#22d3ee',
  },
  {
    id: 'ANOM-DEEP-ECHO',
    code: 'SIG-A02',
    name: 'Eco Subespacial de Borde Exterior',
    sectorId: 'SECTOR_NORTH',
    frequencyLabel: '884.2 MHz · Portadora Profunda',
    description:
      'Aísla una señal residual de largo alcance y desbloquea la muestra SMP-ANOM-VOID en el Laboratorio.',
    unlockedSampleId: 'SMP-ANOM-VOID',
    accentColorHex: '#a78bfa',
  },
  {
    id: 'ANOM-POLYGON-CLUSTER',
    code: 'SIG-A03',
    name: 'Resonancia Cristalina de Alta Densidad',
    sectorId: 'SECTOR_EAST',
    frequencyLabel: '319.5 MHz · Pulso Geométrico',
    description:
      'Triangula concentraciones de polígonos pentagonales y registra la muestra SMP-POLY-PENTAGON para análisis.',
    unlockedSampleId: 'SMP-POLY-PENTAGON',
    accentColorHex: '#f59e0b',
  },
];

export type TacticalPingId =
  | 'PING_RALLY_OPERATIONS'
  | 'PING_RALLY_HANGAR'
  | 'PING_ASSIST_REQUEST'
  | 'PING_REACTOR_CHECK'
  | 'PING_SECURITY_ALERT'
  | 'PING_LAB_COOP'
  | 'PING_THREAT_SOUTH';

export interface TacticalPingSpec {
  readonly id: TacticalPingId;
  readonly code: string;
  readonly category: 'RALLY' | 'ASSIST' | 'TACTICAL' | 'STATION';
  readonly label: string;
  readonly messageTemplate: string;
  readonly targetRoomLabel: string;
  readonly accentColorHex: string;
}

export const STATION_TACTICAL_PINGS_CATALOG: readonly TacticalPingSpec[] = [
  {
    id: 'PING_RALLY_OPERATIONS',
    code: 'COM-01',
    category: 'RALLY',
    label: 'Reunión en Centro de Operaciones',
    messageTemplate: 'Solicita reunión táctica de la tripulación en el Centro de Operaciones.',
    targetRoomLabel: 'OPERACIONES (3200, 2840)',
    accentColorHex: '#22d3ee',
  },
  {
    id: 'PING_RALLY_HANGAR',
    code: 'COM-02',
    category: 'RALLY',
    label: 'Reunión en Hangar Principal',
    messageTemplate: 'Convoca a los pilotos en las bahías B-1..B-8 del Hangar Principal.',
    targetRoomLabel: 'HANGAR (3200, 3824)',
    accentColorHex: '#f59e0b',
  },
  {
    id: 'PING_ASSIST_REQUEST',
    code: 'COM-03',
    category: 'ASSIST',
    label: 'Solicitar Asistencia Táctica',
    messageTemplate: 'Solicita apoyo inmediato de escuadrón en su sector actual.',
    targetRoomLabel: 'POSICIÓN DEL PILOTO',
    accentColorHex: '#f43f5e',
  },
  {
    id: 'PING_REACTOR_CHECK',
    code: 'COM-04',
    category: 'STATION',
    label: 'Aviso: Supervisar Reactor',
    messageTemplate: 'Recomienda revisar temperatura y distribución de circuitos en el Reactor.',
    targetRoomLabel: 'REACTOR (2480, 2500)',
    accentColorHex: '#f97316',
  },
  {
    id: 'PING_SECURITY_ALERT',
    code: 'COM-05',
    category: 'STATION',
    label: 'Aviso: Verificar Seguridad y Compuertas',
    messageTemplate: 'Solicita comprobar cámaras, nivel de alarma y puertas en Seguridad.',
    targetRoomLabel: 'SEGURIDAD (2480, 2960)',
    accentColorHex: '#fb7185',
  },
  {
    id: 'PING_LAB_COOP',
    code: 'COM-06',
    category: 'STATION',
    label: 'Apoyo en Proyecto Cooperativo',
    messageTemplate: 'Invita a contribuir recursos en los proyectos cooperativos del Laboratorio.',
    targetRoomLabel: 'LABORATORIO (3920, 2500)',
    accentColorHex: '#a78bfa',
  },
  {
    id: 'PING_THREAT_SOUTH',
    code: 'COM-07',
    category: 'TACTICAL',
    label: 'Alerta: Actividad Hostil al Sur',
    messageTemplate: 'Advierte presencia de amenazas cerca del corredor del Escudo Magnético Sur.',
    targetRoomLabel: 'SECTOR SUR · ESCUDO',
    accentColorHex: '#38bdf8',
  },
];

export const STATION_COMMUNICATIONS_CONFIG = {
  /** Radio de detección confirmada desde el centro de la estación (3200, 3200) según nivel del circuito COMMUNICATIONS (1..4). */
  confirmedRadarRadiusByCommsLevelPx: {
    1: 1450,
    2: 1850,
    3: 2350,
    4: 2900,
  } as const,
  /** Radio de detección local confirmada alrededor de cualquier nave/piloto aliado conectado. */
  alliedLocalSensorRadiusPx: 620,
  /** Bonificación temporal al radio confirmado cuando hay un barrido de escaneo activo. */
  activeScanBoostRadiusBonusPx: 750,
  /** Ancho del anillo exterior donde las entidades no confirmadas aparecen únicamente como señal desconocida (sin revelar identidad exacta). */
  unknownSignalOuterBandPx: 750,
  /** Duración de la bonificación de barrido activo tras ejecutar un escaneo de sector (ms). */
  sectorScanActiveBoostDurationMs: 12000,
  /** Tiempo de reutilización del escaneo de sector (ms). */
  sectorScanCooldownMs: 5000,
  /** Tiempo de reutilización reducido cuando COMMUNICATIONS >= 3 (ms). */
  sectorScanHighCommsCooldownMs: 3000,
  /** Coste de un escaneo de sector validado por el servidor. */
  sectorScanCost: {
    parts: 4,
    modules: 0,
  },
  /** Tiempo de reutilización del escaneo de señales/anomalías (ms). */
  anomalyScanCooldownMs: 6000,
  /** Coste del escaneo de señales/anomalías validado por el servidor. */
  anomalyScanCost: {
    parts: 6,
    modules: 1,
  },
  /** Tiempo mínimo entre mensajes tácticos rápidos por jugador (ms). */
  tacticalPingCooldownMs: 1200,
  maxCommsHistoryEntries: 16,
  maxStationAlertEntries: 14,
} as const;

export type RadarThreatVisibilityStatus =
  | 'CONFIRMED'
  | 'UNKNOWN_SIGNAL'
  | 'UNDETECTED';

export interface RadarClassificationResult {
  readonly status: RadarThreatVisibilityStatus;
  readonly distanceFromStationCenterPx: number;
  readonly sectorId: StationScanSectorId;
  /** Coordenadas aproximadas de sector cuando es UNKNOWN_SIGNAL (para no filtrar la posición exacta no detectada). */
  readonly sectorApproximateX: number;
  readonly sectorApproximateY: number;
}

export function classifyWorldPointSector(x: number, y: number): StationScanSectorId {
  if (x >= 2000 && x <= 4400 && y >= 2100 && y <= 4300) {
    return 'SECTOR_STATION_INTERIOR';
  }
  const dx = x - 3200;
  const dy = y - 3200;
  if (Math.abs(dy) >= Math.abs(dx)) {
    return dy < 0 ? 'SECTOR_NORTH' : 'SECTOR_SOUTH';
  }
  return dx >= 0 ? 'SECTOR_EAST' : 'SECTOR_WEST';
}

export function computeStationRadarDetectionRangePx(
  commsLevel: number,
  scanBoostRemainingMs: number,
  scannedSectorId?: string | null,
  targetSectorId?: StationScanSectorId
): { confirmedRadiusPx: number; unknownOuterRadiusPx: number } {
  const safeLevel = (
    commsLevel >= 4 ? 4 : commsLevel === 3 ? 3 : commsLevel === 1 ? 1 : 2
  ) as 1 | 2 | 3 | 4;
  const baseConfirmed =
    STATION_COMMUNICATIONS_CONFIG.confirmedRadarRadiusByCommsLevelPx[safeLevel];
  const hasBoost = scanBoostRemainingMs > 0;
  const sectorBonus =
    hasBoost &&
    scannedSectorId &&
    targetSectorId &&
    scannedSectorId === targetSectorId
      ? STATION_COMMUNICATIONS_CONFIG.activeScanBoostRadiusBonusPx + 350
      : hasBoost
        ? STATION_COMMUNICATIONS_CONFIG.activeScanBoostRadiusBonusPx
        : 0;
  const confirmedRadiusPx = baseConfirmed + sectorBonus;
  const unknownOuterRadiusPx =
    confirmedRadiusPx + STATION_COMMUNICATIONS_CONFIG.unknownSignalOuterBandPx;
  return { confirmedRadiusPx, unknownOuterRadiusPx };
}

/**
 * Determina de manera idéntica en servidor y cliente si una amenaza exterior está:
 *  - `CONFIRMED`: dentro del alcance confirmado de la estación o de un aliado (se muestra posición y arquetipo real).
 *  - `UNKNOWN_SIGNAL`: en la banda exterior de sensores (se reporta solo una señal no identificada en el sector, sin revelar posición exacta ni arquetipo).
 *  - `UNDETECTED`: fuera del alcance legítimo (oculta en el radar de Comunicaciones y Mapa Táctico).
 */
export function classifyThreatOnStationRadar(
  enemyX: number,
  enemyY: number,
  commsLevel: number,
  scanBoostRemainingMs: number,
  lastScannedSectorId: string | null | undefined,
  alliedPositions: readonly { readonly x: number; readonly y: number }[]
): RadarClassificationResult {
  const sectorId = classifyWorldPointSector(enemyX, enemyY);
  const distanceFromStationCenterPx = Math.round(
    Math.hypot(enemyX - 3200, enemyY - 3200)
  );
  const { confirmedRadiusPx, unknownOuterRadiusPx } =
    computeStationRadarDetectionRangePx(
      commsLevel,
      scanBoostRemainingMs,
      lastScannedSectorId,
      sectorId
    );

  let nearAlly = false;
  for (const ally of alliedPositions) {
    if (
      Math.hypot(enemyX - ally.x, enemyY - ally.y) <=
      STATION_COMMUNICATIONS_CONFIG.alliedLocalSensorRadiusPx
    ) {
      nearAlly = true;
      break;
    }
  }

  // Cuantizar la posición aproximada a celdas de 450 px para señales desconocidas
  const sectorApproximateX = Math.round(enemyX / 450) * 450;
  const sectorApproximateY = Math.round(enemyY / 450) * 450;

  if (nearAlly || distanceFromStationCenterPx <= confirmedRadiusPx) {
    return {
      status: 'CONFIRMED',
      distanceFromStationCenterPx,
      sectorId,
      sectorApproximateX: Math.round(enemyX),
      sectorApproximateY: Math.round(enemyY),
    };
  }

  if (distanceFromStationCenterPx <= unknownOuterRadiusPx) {
    return {
      status: 'UNKNOWN_SIGNAL',
      distanceFromStationCenterPx,
      sectorId,
      sectorApproximateX,
      sectorApproximateY,
    };
  }

  return {
    status: 'UNDETECTED',
    distanceFromStationCenterPx,
    sectorId,
    sectorApproximateX,
    sectorApproximateY,
  };
}

export interface CommsHistoryEventEntry {
  readonly id: string;
  readonly timestampMs: number;
  readonly actorName: string;
  readonly kind: 'SECTOR_SCAN' | 'ANOMALY_SCAN' | 'TACTICAL_PING' | 'SIGNAL_DETECTED';
  readonly targetId: string;
  readonly title: string;
  readonly summary: string;
}

export interface StationAlertEntry {
  readonly id: string;
  readonly dedupeKey: string;
  readonly timestampMs: number;
  readonly severity: 'INFO' | 'WARNING' | 'CRITICAL';
  readonly category: 'REACTOR' | 'SECURITY' | 'THREAT' | 'MISSION' | 'LABORATORY' | 'TACTICAL';
  readonly title: string;
  readonly detail: string;
}

// ============================================================================
// C. CENTRO DE OPERACIONES — MISIONES, DIRECTIVAS DE ANFITRIÓN E HISTORIAL
// ============================================================================

export type StationMissionId =
  | 'MIS-IND-RECON-SCAN'
  | 'MIS-IND-SCIENCE-ANALYSIS'
  | 'MIS-IND-TACTICAL-READINESS'
  | 'MIS-COOP-PERIMETER-SWEEP'
  | 'MIS-COOP-HOST-AEGIS-PROTOCOL'
  | 'MIS-COOP-HOST-UNIFIED-SYNTHESIS';

export type StationMissionScope = 'INDIVIDUAL' | 'COOPERATIVE';

export type StationMissionStatus = 'AVAILABLE' | 'ACTIVE' | 'COMPLETED';

export interface StationMissionSpec {
  readonly id: StationMissionId;
  readonly code: string;
  readonly scope: StationMissionScope;
  readonly name: string;
  readonly subtitle: string;
  readonly description: string;
  readonly requiresHostAuthorization: boolean;
  readonly targetProgress: number;
  readonly objectiveStepsLabel: readonly string[];
  readonly reward: {
    readonly parts: number;
    readonly modules: number;
  };
  readonly accentColorHex: string;
}

export const STATION_MISSIONS_CATALOG: readonly StationMissionSpec[] = [
  // Misiones Individuales (1..3)
  {
    id: 'MIS-IND-RECON-SCAN',
    code: 'OP-IND-01',
    scope: 'INDIVIDUAL',
    name: 'Reconocimiento Sensorial Orbital',
    subtitle: 'Misión Individual · Comunicaciones y Radar',
    description:
      'Ejecuta al menos un barrido de escaneo en la Sala de Comunicaciones o transmite un aviso táctico de coordinación a la sala.',
    requiresHostAuthorization: false,
    targetProgress: 1,
    objectiveStepsLabel: [
      'Ejecutar un escaneo de sector/anomalía o emitir un aviso táctico en Comunicaciones (0/1)',
    ],
    reward: { parts: 12, modules: 2 },
    accentColorHex: '#38bdf8',
  },
  {
    id: 'MIS-IND-SCIENCE-ANALYSIS',
    code: 'OP-IND-02',
    scope: 'INDIVIDUAL',
    name: 'Catalogación Científica de Campo',
    subtitle: 'Misión Individual · Laboratorio',
    description:
      'Analiza al menos una muestra científica en el Laboratorio o inicia una línea de investigación individual.',
    requiresHostAuthorization: false,
    targetProgress: 1,
    objectiveStepsLabel: [
      'Analizar 1 muestra científica o iniciar 1 investigación en el Laboratorio (0/1)',
    ],
    reward: { parts: 14, modules: 2 },
    accentColorHex: '#a78bfa',
  },
  {
    id: 'MIS-IND-TACTICAL-READINESS',
    code: 'OP-IND-03',
    scope: 'INDIVIDUAL',
    name: 'Protocolo de Alistamiento Táctico',
    subtitle: 'Misión Individual · Preparación Operativa',
    description:
      'Verifica el estado operativo de tu piloto/nave y registra un hito de alistamiento en cualquiera de las instalaciones de Aegis-Hex.',
    requiresHostAuthorization: false,
    targetProgress: 2,
    objectiveStepsLabel: [
      'Completar 2 acciones operativas verificadas por el servidor (análisis, escaneo, contribución o hito de misión)',
    ],
    reward: { parts: 16, modules: 3 },
    accentColorHex: '#34d399',
  },

  // Misiones Cooperativas de Sala (4..6)
  {
    id: 'MIS-COOP-PERIMETER-SWEEP',
    code: 'OP-COOP-01',
    scope: 'COOPERATIVE',
    name: 'Barrido Coordinado del Perímetro Aegis',
    subtitle: 'Operación Cooperativa de Sala · Abierta a la Tripulación',
    description:
      'Coordina entre los miembros de la sala escaneos de sector, análisis de muestras y verificación táctica del perímetro orbital.',
    requiresHostAuthorization: false,
    targetProgress: 3,
    objectiveStepsLabel: [
      'Alcanzar 3 hitos operativos combinados de la tripulación (escaneos, análisis o avances tácticos)',
    ],
    reward: { parts: 18, modules: 3 },
    accentColorHex: '#22d3ee',
  },
  {
    id: 'MIS-COOP-HOST-AEGIS-PROTOCOL',
    code: 'OP-MANDO-01',
    scope: 'COOPERATIVE',
    name: 'Directiva de Mando: Protocolo Escudo Aegis',
    subtitle: 'Operación Estratégica · Requiere Autorización del Anfitrión',
    description:
      'Operación de alto nivel que solo el anfitrión puede activar desde el Centro de Operaciones. Coordina Reactor, Seguridad, Comunicaciones y Operaciones.',
    requiresHostAuthorization: true,
    targetProgress: 3,
    objectiveStepsLabel: [
      'Autorización de inicio por el Anfitrión de la sala',
      'Supervisión de Reactor/Seguridad y ejecución de 3 hitos cooperativos de estación',
    ],
    reward: { parts: 22, modules: 4 },
    accentColorHex: '#f59e0b',
  },
  {
    id: 'MIS-COOP-HOST-UNIFIED-SYNTHESIS',
    code: 'OP-MANDO-02',
    scope: 'COOPERATIVE',
    name: 'Directiva de Mando: Síntesis Orbital Unificada',
    subtitle: 'Operación Científica · Requiere Autorización del Anfitrión',
    description:
      'Directiva científica activada por el anfitrión para impulsar el análisis de muestras, proyectos cooperativos de Laboratorio y sondeos de anomalías.',
    requiresHostAuthorization: true,
    targetProgress: 3,
    objectiveStepsLabel: [
      'Autorización de inicio por el Anfitrión de la sala',
      'Completar 3 hitos científicos o de sondeo entre los pilotos conectados',
    ],
    reward: { parts: 24, modules: 5 },
    accentColorHex: '#e879f9',
  },
];

export type HostOperationDirectiveId =
  | 'DIR_STANDARD_READINESS'
  | 'DIR_SCIENCE_PRIORITY'
  | 'DIR_DEFENSE_COORDINATION'
  | 'DIR_RECON_SWEEP';

export interface HostOperationDirectiveSpec {
  readonly id: HostOperationDirectiveId;
  readonly code: string;
  readonly name: string;
  readonly summary: string;
  readonly recommendedFacilities: string;
  readonly accentColorHex: string;
}

export const STATION_HOST_DIRECTIVES_CATALOG: readonly HostOperationDirectiveSpec[] = [
  {
    id: 'DIR_STANDARD_READINESS',
    code: 'DIR-01',
    name: 'Guardia Orbital Estándar',
    summary: 'Equilibrio operativo entre las 9 instalaciones de Aegis-Hex.',
    recommendedFacilities: 'Centro de Operaciones · Hangar · Reactor',
    accentColorHex: '#22d3ee',
  },
  {
    id: 'DIR_SCIENCE_PRIORITY',
    code: 'DIR-02',
    name: 'Prioridad Científica y Sondeo',
    summary: 'Focaliza a la tripulación en el análisis de muestras, investigaciones y proyectos cooperativos.',
    recommendedFacilities: 'Laboratorio · Comunicaciones',
    accentColorHex: '#a78bfa',
  },
  {
    id: 'DIR_DEFENSE_COORDINATION',
    code: 'DIR-03',
    name: 'Coordinación Defensiva Perimetral',
    summary: 'Prioriza vigilancia de cámaras, estabilidad térmica del Reactor y supervisión del Escudo Sur.',
    recommendedFacilities: 'Seguridad · Reactor · Hangar',
    accentColorHex: '#f43f5e',
  },
  {
    id: 'DIR_RECON_SWEEP',
    code: 'DIR-04',
    name: 'Exploración y Barrido Multisectorial',
    summary: 'Prioriza escaneos de sectores orbitales, detección temprana de amenazas y misiones de reconocimiento.',
    recommendedFacilities: 'Comunicaciones · Centro de Operaciones',
    accentColorHex: '#38bdf8',
  },
];

export interface OperationsHistoryEntry {
  readonly id: string;
  readonly timestampMs: number;
  readonly actorName: string;
  readonly category: 'MISSION' | 'DIRECTIVE' | 'COOP_CONTRIBUTION' | 'STATION_EVENT';
  readonly targetId: string;
  readonly title: string;
  readonly summary: string;
}

// ============================================================================
// VALIDADORES Y BUSCADORES DE CATÁLOGO (ETAPA 4.4)
// ============================================================================

export function findLabSampleById(
  sampleId: string | undefined | null
): LabSampleSpec | undefined {
  if (!sampleId) return undefined;
  return STATION_LAB_SAMPLES_CATALOG.find((s) => s.id === sampleId);
}

export function isValidLabSampleId(value: unknown): value is LabSampleId {
  return STATION_LAB_SAMPLES_CATALOG.some((s) => s.id === value);
}

export function findResearchNodeById(
  researchId: string | undefined | null
): ResearchNodeSpec | undefined {
  if (!researchId) return undefined;
  return STATION_RESEARCH_NODES_CATALOG.find((r) => r.id === researchId);
}

export function isValidResearchNodeId(value: unknown): value is ResearchNodeId {
  return STATION_RESEARCH_NODES_CATALOG.some((r) => r.id === value);
}

export function findCoopProjectById(
  projectId: string | undefined | null
): CoopResearchProjectSpec | undefined {
  if (!projectId) return undefined;
  return STATION_COOP_PROJECTS_CATALOG.find((p) => p.id === projectId);
}

export function isValidCoopResearchProjectId(
  value: unknown
): value is CoopResearchProjectId {
  return STATION_COOP_PROJECTS_CATALOG.some((p) => p.id === value);
}

export function findScanSectorById(
  sectorId: string | undefined | null
): StationScanSectorSpec | undefined {
  if (!sectorId) return undefined;
  return STATION_SCAN_SECTORS_CATALOG.find((s) => s.id === sectorId);
}

export function isValidStationScanSectorId(
  value: unknown
): value is StationScanSectorId {
  return STATION_SCAN_SECTORS_CATALOG.some((s) => s.id === value);
}

export function findAnomalySignalById(
  signalId: string | undefined | null
): StationAnomalySignalSpec | undefined {
  if (!signalId) return undefined;
  return STATION_ANOMALY_SIGNALS_CATALOG.find((s) => s.id === signalId);
}

export function isValidStationAnomalySignalId(
  value: unknown
): value is StationAnomalySignalId {
  return STATION_ANOMALY_SIGNALS_CATALOG.some((s) => s.id === value);
}

export function findTacticalPingById(
  pingId: string | undefined | null
): TacticalPingSpec | undefined {
  if (!pingId) return undefined;
  return STATION_TACTICAL_PINGS_CATALOG.find((p) => p.id === pingId);
}

export function isValidTacticalPingId(value: unknown): value is TacticalPingId {
  return STATION_TACTICAL_PINGS_CATALOG.some((p) => p.id === value);
}

export function findStationMissionById(
  missionId: string | undefined | null
): StationMissionSpec | undefined {
  if (!missionId) return undefined;
  return STATION_MISSIONS_CATALOG.find((m) => m.id === missionId);
}

export function isValidStationMissionId(
  value: unknown
): value is StationMissionId {
  return STATION_MISSIONS_CATALOG.some((m) => m.id === value);
}

export function findHostDirectiveById(
  directiveId: string | undefined | null
): HostOperationDirectiveSpec | undefined {
  if (!directiveId) return undefined;
  return STATION_HOST_DIRECTIVES_CATALOG.find((d) => d.id === directiveId);
}

export function isValidHostOperationDirectiveId(
  value: unknown
): value is HostOperationDirectiveId {
  return STATION_HOST_DIRECTIVES_CATALOG.some((d) => d.id === value);
}
