/**
 * What the match recorder lets through, both into its log and back to the agent.
 *
 * A page's reply is untrusted text: other players choose their names, and the
 * server words its messages. So nothing is copied by default. A field is named
 * here, and a string is kept only if it is a slot id or one of a closed list.
 * Names, looks and messages are never copied.
 */

const words = text => new Set(text.split(' '));
const STATUS = words('none live delayed invalid frozen');
const CONNECTION = words('idle connecting joined running ended closed error');
const PHASE = words('lobby countdown fighting results');
const MODE = words('score-brawl last-man-standing deathmatch wave');
const ARENA = words('station mesku kkauppa tyovaentalo koulu');
const ACTION = words('idle jump punch kick jumpkick hit ko knockdown down getup grab lift throw-body carried ' +
  'thrown guard swing throw spin pounce quake staff whistle handbag slide rush');
const TEAM = words('players enemies');
const ENEMY = words('runner bruiser boss');
const KIND = words('bottle racket umbrella broom chair crate');
const ITEM_STATE = words('ground held airborne broken');
const END = words('elimination frag-limit time waves-cleared');
const OUTCOME = words('expired replaced released blur timeout match-over disconnected');
const REFUSAL = words('wrong-agent invalid duplicate-seq not-fighting link-stale wrong-match stale');

export const isRecord = value => typeof value === 'object' && value !== null && !Array.isArray(value);
const record = value => (isRecord(value) ? value : {});
const list = (value, max = 16) => (Array.isArray(value) ? value.slice(0, max) : []);
const num = value => (Number.isFinite(value) ? value : null);
export const count = value => (Number.isSafeInteger(value) && value >= 0 ? value : null);
const flag = value => (typeof value === 'boolean' ? value : null);
/** A word of the list; `unrecognized` says that something else was there. */
const word = (allowed, value) => {
  if (value === null || value === undefined) return null;
  return allowed.has(value) ? value : 'unrecognized';
};
const slot = value => (typeof value === 'string' && /^P[1-8]$/.test(value) ? value : null);
const slots = value => list(value, 8).map(slot).filter(Boolean);
const objectId = value => (typeof value === 'string' && /^O[0-9]{1,9}$/.test(value) ? value : null);

function fighterView(raw) {
  const fighter = record(raw);
  return {
    id: slot(fighter.id),
    you: flag(fighter.you),
    x: num(fighter.x),
    y: num(fighter.y),
    z: num(fighter.z),
    facing: num(fighter.facing),
    health: num(fighter.health),
    score: num(fighter.score),
    frags: num(fighter.frags),
    deaths: num(fighter.deaths),
    eliminated: flag(fighter.eliminated),
    action: word(ACTION, fighter.action),
    protected: flag(fighter.protected),
    specialReady: flag(fighter.specialReady),
    team: word(TEAM, fighter.team),
    enemy: word(ENEMY, fighter.enemy),
  };
}

function itemView(raw) {
  const item = record(raw);
  return {
    id: objectId(item.id),
    kind: word(KIND, item.kind),
    state: word(ITEM_STATE, item.state),
    x: num(item.x),
    y: num(item.y),
    z: num(item.z),
    holder: slot(item.holder),
  };
}

function resultView(raw) {
  if (!isRecord(raw)) return null;
  return {
    winner: slot(raw.winner),
    reason: word(END, raw.reason),
    ranking: list(raw.ranking, 8).map(entry => ({
      id: slot(record(entry).id),
      rank: count(record(entry).rank),
      metric: num(record(entry).metric),
    })),
  };
}

/** The whitelisted copy of one `observe` reply, or null if it is not one. */
export function observationView(raw) {
  if (!isRecord(raw) || raw.ok !== true) return null;
  const seq = count(raw.seq);
  const match = count(raw.match);
  if (seq === null || seq < 1 || match === null) return null;
  const lobby = record(raw.lobby);
  return {
    seq,
    match,
    tick: count(raw.tick),
    action: isRecord(raw.action)
      ? { framesSent: count(raw.action.framesSent), ticks: count(raw.action.ticks) }
      : null,
    observationStatus: word(STATUS, raw.observationStatus),
    usable: raw.usable === true,
    connection: word(CONNECTION, raw.connection),
    you: slot(raw.you),
    snapshotAgeMs: num(raw.snapshotAgeMs),
    stale: flag(raw.stale),
    phase: word(PHASE, raw.phase),
    countdownSeconds: num(raw.countdownSeconds),
    remainingSeconds: num(raw.remainingSeconds),
    mode: word(MODE, raw.mode),
    arena: word(ARENA, raw.arena),
    lobby: {
      seats: slots(lobby.seats),
      joined: slots(lobby.joined),
      ready: slots(lobby.ready),
      bots: slots(lobby.bots),
      host: slot(lobby.host),
    },
    fighters: list(raw.fighters).map(fighterView),
    objects: list(raw.objects).map(itemView),
    wave: isRecord(raw.wave)
      ? { number: count(raw.wave.number), enemiesRemaining: count(raw.wave.enemiesRemaining) }
      : null,
    result: resultView(raw.result),
  };
}

/** The whitelisted copy of one `act` reply, or null if it is not one. */
export function actReplyView(raw) {
  if (!isRecord(raw)) return null;
  if (raw.ok === false) return { ok: false, reason: word(REFUSAL, raw.reason) };
  if (raw.ok !== true) return null;
  return { ok: true, outcome: word(OUTCOME, raw.outcome), framesSent: count(raw.framesSent), tick: count(raw.tick) };
}
