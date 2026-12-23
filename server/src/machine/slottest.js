import { logEvent } from '../db.js';
import { AppError } from '../errors.js';
import { activeContest } from '../services/contests.js';
import { getTestMode } from '../services/service.js';
import { getMaintenance } from '../services/maintenance.js';

/**
 * Test di laboratorio: erogazione sequenziale delle piste, una dopo l'altra, con una pausa.
 * Vietato con un concorso in corso o con la modalità prova attiva, salvo in modalità manutenzione
 * (il gioco è sospeso e il concorso non viene toccato). Un solo test alla volta; si può interrompere.
 */
export class SlotTest {
  constructor({ db, now, ctl, onChange = () => {}, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
    this.db = db;
    this.now = now;
    this.ctl = ctl;
    this.onChange = onChange;
    this.sleep = sleep;
    this.run = null; // ultimo test (in corso o concluso)
  }

  get running() {
    return this.run?.status === 'running';
  }

  /** Motivo per cui il test non si può avviare ora (null se si può). */
  blocker() {
    const now = this.now();
    const why = this.contestBlocker(now);
    if (why) return why;
    const st = this.ctl?.status();
    if (!st || st.driver === 'none') return 'La comunicazione con la macchina è disattivata';
    if (st.status !== 'connected') return 'La macchina non è collegata';
    if (st.busy || st.queue > 0) return 'La macchina sta già erogando';
    return null;
  }

  /** Concorso in corso o modalità prova, senza manutenzione: il test non è consentito. */
  contestBlocker(now) {
    if (getMaintenance(this.db, now).active) return null;
    const c = activeContest(this.db, now);
    if (c) return `Il concorso «${c.name}» è in corso: il test delle piste si può fare solo senza concorsi in corso, oppure in modalità manutenzione`;
    if (getTestMode(this.db, now).active) return 'La modalità prova del touchscreen è attiva: terminala prima del test delle piste';
    return null;
  }

  info() {
    return { run: this.run, blocked: this.running ? null : this.blocker() };
  }

  start({ codes, pause_s = 3, repeat = 1 }, actor) {
    if (this.running) throw new AppError('Un test delle piste è già in corso', { status: 409 });
    const why = this.blocker();
    if (why) throw new AppError(why, { status: 409, code: 'SLOT_TEST_BLOCKED' });
    const enabled = this.db
      .prepare('SELECT code FROM machine_slots WHERE enabled = 1 ORDER BY row_idx, col_idx')
      .all()
      .map((r) => r.code);
    const list = Array.isArray(codes) && codes.length ? enabled.filter((c) => codes.map(String).includes(c)) : enabled;
    if (list.length === 0) throw new AppError('Nessuna pista attiva da provare');
    const pause = Math.min(60, Math.max(1, Number(pause_s) || 3));
    const times = Math.min(10, Math.max(1, Math.trunc(Number(repeat) || 1)));
    const steps = list.flatMap((code) => Array.from({ length: times }, () => code));
    this.run = {
      status: 'running',
      started_at: this.now(),
      ended_at: null,
      actor,
      pause_s: pause,
      repeat: times,
      total: steps.length,
      done: 0,
      current: null,
      results: [],
      stop: false,
    };
    logEvent(this.db, { type: 'machine.slot_test', actor, level: 'warn', message: `Test delle piste avviato: ${list.length} piste × ${times}, pausa ${pause} s` }, this.now());
    this.onChange();
    this.loop(steps).catch((e) => this.finish('error', e.message));
    return this.info();
  }

  stop(actor) {
    if (!this.running) return this.info();
    this.run.stop = true;
    this.run.stopped_by = actor;
    this.onChange();
    return this.info();
  }

  async loop(steps) {
    for (let i = 0; i < steps.length; i++) {
      const r = this.run;
      if (r.stop) return this.finish('stopped');
      // Un concorso potrebbe iniziare durante il test, o la manutenzione finire con un concorso in corso: ci si ferma.
      const why = this.contestBlocker(this.now());
      if (why) return this.finish('stopped', `Interrotto: ${why.split(':')[0].toLowerCase()}`);
      r.current = steps[i];
      this.onChange();
      let res;
      try {
        res = await this.ctl.testVend(steps[i], r.actor, { quiet: true });
      } catch (e) {
        res = { code: steps[i], ok: false, acked: null, error: e.message };
      }
      r.results.push({ code: steps[i], at: this.now(), ok: !!res.ok, acked: res.acked ?? null, ms: res.ms ?? null, error: res.error ?? null, simulated: !!res.simulated });
      r.done = i + 1;
      r.current = null;
      this.onChange();
      if (res.error && /non connessa|non collegata|disattivata/i.test(res.error)) return this.finish('error', res.error);
      if (i < steps.length - 1) {
        const until = Date.now() + r.pause_s * 1000;
        while (Date.now() < until && !r.stop) await this.sleep(Math.min(250, until - Date.now()));
      }
    }
    return this.finish('done');
  }

  finish(status, note = null) {
    const r = this.run;
    r.status = status;
    r.ended_at = this.now();
    r.current = null;
    r.note = note;
    const ack = r.results.filter((x) => x.acked === true).length;
    const noAck = r.results.filter((x) => x.acked === false).map((x) => x.code);
    const failed = r.results.filter((x) => !x.ok).map((x) => x.code);
    const label = { done: 'completato', stopped: 'interrotto', error: 'interrotto per errore' }[status];
    logEvent(
      this.db,
      {
        type: 'machine.slot_test',
        actor: r.stopped_by ?? r.actor,
        level: failed.length || noAck.length || status === 'error' ? 'warn' : 'info',
        message: `Test delle piste ${label}: ${r.done}/${r.total} erogazioni, ${ack} confermate${noAck.length ? `, senza conferma: ${[...new Set(noAck)].join(' ')}` : ''}${failed.length ? `, non riuscite: ${[...new Set(failed)].join(' ')}` : ''}${note ? ` (${note})` : ''}`,
        data: { results: r.results },
      },
      this.now(),
    );
    this.onChange();
  }
}
