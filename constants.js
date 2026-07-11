// ── Stroke / distance / age-group constants + pure helpers ───────────────────

export const DB_STROKE = {
  fly:    'butterfly',
  free:   'freestyle',
  back:   'backstroke',
  breast: 'breaststroke',
  im:     'medley',
};

export const DB_STROKE_KEY = { butterfly: 'fly', freestyle: 'free', backstroke: 'back', breaststroke: 'breast', medley: 'im' };

export const STROKE_LABEL_KEY = {
  butterfly:    'strokeFly',
  freestyle:    'strokeFree',
  backstroke:   'strokeBack',
  breaststroke: 'strokeBreast',
  medley:       'strokeIM',
};

export const STROKE_KEY_MAP = {
  fly: 'strokeFly', free: 'strokeFree', back: 'strokeBack',
  breast: 'strokeBreast', im: 'strokeIM',
};

export const STROKE_DISTANCES = {
  fly:    [50, 100, 200],
  free:   [50, 100, 200, 400, 800, 1500],
  back:   [50, 100, 200],
  breast: [50, 100, 200],
  im:     [100, 200, 400],
};

export const STROKES = ['fly', 'free', 'back', 'breast', 'im'];

export function validDistancesFor(stroke) {
  return STROKE_DISTANCES[stroke] ?? [100];
}

export function validCoursesFor(stroke, distance) {
  if (stroke === 'im' && distance === 100) return ['25m'];
  return ['25m', '50m'];
}

export function snapDistance(stroke, currentDistance) {
  const valid = validDistancesFor(stroke);
  if (valid.includes(currentDistance)) return currentDistance;
  return currentDistance < valid[0] ? valid[0] : valid[valid.length - 1];
}


// PALETTE is the single shared comparison palette, imported from the chart theme.

// Age groups — age is computed as (year_of_event - birth_year), not current age.
// Edit this list to update all sections that use AGE_GROUPS.
export const AGE_GROUPS = [
  { key: 'juniorit', fi: 'Juniorit', en: 'Juniors', minAge: null, maxAge: 9    },
  { key: 'rollot',  fi: 'Rollot',  en: 'Rollot',  minAge: 10, maxAge: 12   },
  { key: 'ikm',     fi: 'IKM',     en: 'IKM',     minAge: 13, maxAge: 16   },
  { key: 'nsm',     fi: 'NSM',     en: 'NSM',     minAge: 17, maxAge: 18   },
  { key: 'sm',      fi: 'SM',      en: 'SM',      minAge: 19, maxAge: 24   },
  { key: 'masters', fi: 'Masters', en: 'Masters', minAge: 25, maxAge: null },
];

// ── Ikäryhmävertailu (Tab F) ─────────────────────────────────────────────────
// One distinct colour per selected birth-year cohort, cycled by sort order.
export const AGE_PALETTE = ['#0097A7', '#e67e22', '#27ae60', '#8e44ad', '#c0392b', '#f39c12', '#2980b9', '#16a085'];

// Fixed X-axis bucket step for the Jakauma distribution chart, per metric mode.
export const JAKAUMA_STEP = {
  aqua:    50,
  rudolph: 2,
  suil:    5,
  time:    { 50: 5, 100: 10, 200: 15, 400: 30, 800: 60, 1500: 120 },
};


// Tab-nav icons (inline SVG)
export const TAB_ICONS = {
  A: `<svg aria-hidden="true" width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="1" y="7" width="3" height="6" rx="1"/><rect x="5.5" y="4" width="3" height="9" rx="1"/><rect x="10" y="1" width="3" height="12" rx="1"/></svg>`,
  B: `<svg aria-hidden="true" width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="6" cy="6" r="4.5"/><line x1="9.5" y1="9.5" x2="13" y2="13"/></svg>`,
  C: `<svg aria-hidden="true" width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="7" cy="5" r="3"/><path d="M1.5 13c0-2.8 2.5-5 5.5-5s5.5 2.2 5.5 5"/></svg>`,
  E: `<svg aria-hidden="true" width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="1" y="1" width="12" height="12" rx="1.5"/><line x1="1" y1="5" x2="13" y2="5"/><line x1="5" y1="5" x2="5" y2="13"/></svg>`,
  F: `<svg aria-hidden="true" width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="1" y="6" width="3" height="7" rx="1"/><rect x="5.5" y="2" width="3" height="11" rx="1"/><rect x="10" y="8" width="3" height="5" rx="1"/></svg>`,
  V: `<svg aria-hidden="true" width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M1 4.2c1.1-2.1 2.2-2.1 3.25 0s2.15 2.1 3.25 0 2.15-2.1 3.25 0 2.15 2.1 3.25 0"/><path d="M1 9.8c1.1-2.1 2.2-2.1 3.25 0s2.15 2.1 3.25 0 2.15-2.1 3.25 0 2.15 2.1 3.25 0"/></svg>`,
  INFO: `<svg aria-hidden="true" width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="7" cy="7" r="6"/><line x1="7" y1="6.5" x2="7" y2="10.5"/><circle cx="7" cy="4" r="0.5" fill="currentColor" stroke="none"/></svg>`,
};
