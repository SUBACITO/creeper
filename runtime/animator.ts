import { AnimationMixer, LoopRepeat, type AnimationAction, type AnimationClip, type Object3D } from 'three';

/** Component of a scene file that moves a model with the clips in its file. */
export const ANIMATOR = 'Animator';

interface Parameter { readonly name: string; readonly type: 'number' | 'boolean' | 'trigger'; readonly value?: number | boolean }
interface State {
  readonly name: string;
  readonly clip?: string;
  /** Mixes clips by the value of a number parameter, instead of playing `clip`. */
  readonly blend?: { readonly parameter: string; readonly clips: readonly { readonly clip: string; readonly at: number }[] } | null;
  readonly speed?: number;
  readonly loop?: boolean;
}
interface Condition { readonly parameter: string; readonly is: '>' | '<' | '=' | '!='; readonly value: number | boolean }
interface Transition {
  /** A state, or `*` for any. */
  readonly from: string;
  readonly to: string;
  /** Seconds the two states are mixed. */
  readonly duration?: number;
  /** Wait until the clip has played once. */
  readonly atEnd?: boolean;
  readonly when?: readonly Condition[];
}
interface Controller {
  readonly entry?: string;
  readonly parameters?: readonly Parameter[];
  readonly states?: readonly State[];
  readonly transitions?: readonly Transition[];
}

interface Motion { readonly at: number; readonly action: AnimationAction; readonly duration: number; share: number }

/** A state that is, or was a moment ago, playing. */
interface Track {
  readonly state: State;
  readonly motions: readonly Motion[];
  /** 0 at the start of the clip, 1 at its end. Clips that are mixed keep the same step this way. */
  phase: number;
  rounds: number;
  weight: number;
}

export interface AnimatorSnapshot {
  readonly state: string | null; readonly values: Readonly<Record<string, number | boolean>>;
  /** From the server, which only says when to go to a state: once for each number. */
  readonly round?: number;
}

/** Runs the states of an Animator component. Scripts only set parameters. */
export class Animator {
  enabled = true;
  private readonly mixer: AnimationMixer;
  private readonly values = new Map<string, number | boolean>();
  private readonly triggers = new Set<string>();
  private readonly tracks = new Map<string, Track>();
  private readonly transitions: readonly Transition[];
  /** The last one is the state it is in; the others fade out. */
  private playing: Track[] = [];
  private fade = 0;
  private round = 0;

  /** @internal */
  constructor(model: Object3D, data: unknown, report: (message: string) => void) {
    this.mixer = new AnimationMixer(model);
    const controller = ((data as { controller?: Controller } | null)?.controller ?? {}) as Controller;
    for (const { name, type, value } of controller.parameters ?? []) {
      if (type === 'trigger') this.triggers.add(name);
      this.values.set(name, value ?? (type === 'number' ? 0 : false));
    }
    const missing = new Set<string>();
    for (const state of controller.states ?? []) {
      const wanted = state.blend ? state.blend.clips : [{ clip: state.clip ?? '', at: 0 }];
      const motions = wanted.flatMap(({ clip: name, at }): Motion[] => {
        const clip = model.animations.find((other) => other.name === name);
        if (!clip) {
          if (name) missing.add(name);
          return [];
        }
        return [{ at, action: this.actionOf(clip), duration: Math.max(clip.duration, 1e-3), share: 0 }];
      });
      this.tracks.set(state.name, { state, motions: motions.sort((a, b) => a.at - b.at), phase: 0, rounds: 0, weight: 0 });
    }
    if (missing.size) report(`the model has no clip ${[...missing].join(', ')}`);
    this.transitions = controller.transitions ?? [];
    const first = this.tracks.get(controller.entry ?? '') ?? this.tracks.values().next().value;
    if (first) {
      first.weight = 1;
      this.playing = [first];
    }
    this.update(0);
  }

  /** Name of the state it is in, or going to. */
  get state(): string | null {
    return this.playing.at(-1)?.state.name ?? null;
  }

  get(parameter: string): number | boolean | undefined {
    return this.values.get(parameter);
  }

  set(parameter: string, value: number | boolean): void {
    if (!this.values.has(parameter)) throw new Error(`the Animator has no parameter "${parameter}"`);
    this.values.set(parameter, value);
  }

  /** True until a transition uses it. */
  trigger(parameter: string): void {
    this.set(parameter, true);
  }

  /** Go to a state without a transition. */
  play(state: string, fade = 0.2): void {
    const track = this.tracks.get(state);
    if (!track) throw new Error(`the Animator has no state "${state}"`);
    this.enter(track, fade);
  }

  /** @internal What another player needs to show the same. */
  snapshot(): AnimatorSnapshot {
    return { state: this.state, values: Object.fromEntries(this.values) };
  }

  /** @internal */
  restore({ state, values, round }: AnimatorSnapshot): void {
    for (const [name, value] of Object.entries(values ?? {})) if (this.values.has(name) && !this.triggers.has(name)) this.values.set(name, value);
    const track = state === null ? undefined : this.tracks.get(state);
    const go = round === undefined ? state !== this.state : round !== this.round;
    if (round !== undefined) this.round = round;
    if (track && go) this.enter(track, 0.2);
  }

  /** @internal */
  update(dt: number): void {
    if (!this.enabled) return;
    for (const track of this.playing) this.advance(track, dt);
    this.follow();
    const current = this.playing.at(-1);
    if (!current) return;
    const before = current.weight;
    current.weight = this.playing.length === 1 || this.fade <= 0 ? 1 : Math.min(1, before + dt / this.fade);
    // The weights always add up to 1, or the model would sink into its rest pose
    const left = before < 1 ? (1 - current.weight) / (1 - before) : 0;
    for (const track of this.playing) if (track !== current) track.weight *= left;
    this.playing = this.playing.filter((track) => {
      if (track === current || track.weight > 1e-4) return true;
      for (const { action } of track.motions) action.stop();
      track.weight = 0;
      return false;
    });
    for (const { state, motions, phase, weight } of this.playing) {
      for (const { action, duration, share } of motions) {
        // Always running, but the time comes from the track: that keeps mixed clips in step
        if (!action.isRunning() && !action.paused) action.play();
        action.paused = true;
        action.enabled = true;
        action.setEffectiveWeight(weight * share);
        action.time = state.loop === false ? Math.min(phase, 1) * duration : (phase % 1) * duration;
      }
    }
    this.mixer.update(0);
  }

  /** @internal */
  dispose(): void {
    this.playing = [];
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.mixer.getRoot() as Object3D);
  }

  /** States may use the same clip and need an action each. */
  private actionOf(clip: AnimationClip): AnimationAction {
    const action = this.mixer.clipAction(clip.clone());
    action.setLoop(LoopRepeat, Infinity);
    return action;
  }

  private advance(track: Track, dt: number): void {
    const { state, motions } = track;
    if (!motions.length) {
      track.rounds = 1;
      return;
    }
    this.share(track);
    const duration = motions.reduce((sum, motion) => sum + motion.duration * motion.share, 0);
    const phase = track.phase + (dt * (state.speed ?? 1)) / duration;
    if (phase >= 1) track.rounds++;
    if (state.loop === false) track.phase = Math.min(Math.max(phase, 0), 1);
    else track.phase = ((phase % 1) + 1) % 1;
  }

  /** How much of each clip a blend plays: the two around the value of the parameter. */
  private share({ state, motions }: Track): void {
    if (!state.blend || motions.length === 1) {
      motions[0]!.share = 1;
      return;
    }
    const value = Number(this.values.get(state.blend.parameter) ?? 0);
    const above = motions.findIndex(({ at }) => at >= value);
    for (const motion of motions) motion.share = 0;
    if (above === 0) motions[0]!.share = 1;
    else if (above < 0) motions.at(-1)!.share = 1;
    else {
      const [low, high] = [motions[above - 1]!, motions[above]!];
      high.share = (value - low.at) / (high.at - low.at);
      low.share = 1 - high.share;
    }
  }

  private follow(): void {
    const current = this.playing.at(-1);
    if (!current) return;
    const next = this.transitions.find(({ from, to, atEnd, when = [] }) =>
      (from === current.state.name || (from === '*' && to !== current.state.name))
      && this.tracks.has(to) && (atEnd || when.length > 0)
      && (!atEnd || current.rounds > 0) && when.every((condition) => this.holds(condition)));
    if (!next) return;
    for (const { parameter } of next.when ?? []) if (this.triggers.has(parameter)) this.values.set(parameter, false);
    this.enter(this.tracks.get(next.to)!, next.duration ?? 0.2);
  }

  private holds({ parameter, is, value }: Condition): boolean {
    const now = this.values.get(parameter);
    if (now === undefined) return false;
    if (this.triggers.has(parameter)) return now === true;
    switch (is) {
      case '>': return now > value;
      case '<': return now < value;
      case '=': return now === value;
      case '!=': return now !== value;
      default: return false;
    }
  }

  private enter(track: Track, fade: number): void {
    // One that still fades out turns back from where it is
    const back = this.playing.includes(track) && track !== this.playing.at(-1) && track.state.loop !== false;
    if (!back) track.phase = 0;
    track.rounds = 0;
    this.playing = [...this.playing.filter((other) => other !== track), track];
    this.fade = fade;
    if (track.motions.length) this.share(track);
  }
}

/** The part of an object that has clips: itself, or the first model inside it. */
export function animatedPart(object: Object3D): Object3D | null {
  let found: Object3D | null = null;
  object.traverse((node) => { if (!found && node.animations.length) found = node; });
  return found;
}
