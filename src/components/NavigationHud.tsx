/**
 * Active turn-by-turn live navigation HUD:
 * - High-contrast Next-Turn Banner at the top
 * - Floating Voice toggle & Recentre button
 * - Compact bottom bar with live remaining ETA, distance, Steps, and End
 * - Wake Lock while navigating (released cleanly on exit)
 */
import { createEffect, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { formatDistance } from "~/lib/format";
import { activeStepFor, projectOntoRoute, speakInstruction } from "~/lib/navigation";
import type { LonLat } from "~/lib/geo";
import { formatArrivalTime, formatDuration, type RouteOption } from "~/lib/routing";
import { ManeuverIcon } from "./DirectionsPanel";

export default function NavigationHud(props: {
  route: RouteOption;
  destinationName: string;
  userPos: LonLat;
  followUser: boolean;
  recalculating: boolean;
  onRecentre: () => void;
  onEnd: () => void;
}) {
  const [voiceOn, setVoiceOn] = createSignal(false);
  const [stepsOpen, setStepsOpen] = createSignal(false);

  const progress = () => projectOntoRoute(props.userPos, props.route.geometry);
  const stepState = () => activeStepFor(progress(), props.route);

  // Speak new step transitions only when user explicitly switched Voice on
  let lastSpokenIdx = -1;
  createEffect(() => {
    if (!voiceOn()) return;
    const st = stepState();
    if (st.arrived && lastSpokenIdx !== 9999) {
      lastSpokenIdx = 9999;
      speakInstruction(`You have arrived at ${props.destinationName}`);
      return;
    }
    if (st.stepIndex !== lastSpokenIdx) {
      lastSpokenIdx = st.stepIndex;
      const dist = st.distanceToNextManeuverM;
      const prefix = dist > 20 ? `In ${formatDistance(dist)}, ` : "";
      speakInstruction(`${prefix}${st.nextStep?.instruction ?? st.currentStep.instruction}`);
    }
  });

  // Request screen wake lock while actively navigating (best-effort)
  onMount(() => {
    let sentinel: { release: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> };
    };
    if (nav.wakeLock) {
      void nav.wakeLock
        .request("screen")
        .then((s) => {
          sentinel = s;
        })
        .catch(() => {});
    }
    onCleanup(() => {
      void sentinel?.release().catch(() => {});
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          /* ignore */
        }
      }
    });
  });

  const displayStep = () => stepState().nextStep ?? stepState().currentStep;

  return (
    <>
      <div class="nav-banner" role="region" aria-live="polite" aria-label="Next turn">
        <Show
          when={!stepState().arrived}
          fallback={
            <div class="row nav-banner-main">
              <span class="nav-turn-icon">
                <ManeuverIcon type="arrive" size={28} />
              </span>
              <div class="nav-turn-copy">
                <strong class="nav-turn-dist">Arrived</strong>
                <span class="nav-turn-instr">{props.destinationName}</span>
              </div>
            </div>
          }
        >
          <div class="row nav-banner-main">
            <span class="nav-turn-icon">
              <ManeuverIcon type={displayStep().maneuver} size={28} />
            </span>
            <div class="nav-turn-copy">
              <strong class="nav-turn-dist">
                {stepState().distanceToNextManeuverM > 15
                  ? `In ${formatDistance(stepState().distanceToNextManeuverM)}`
                  : "Now"}
              </strong>
              <span class="nav-turn-instr">{displayStep().instruction}</span>
            </div>
          </div>
          <Show when={props.recalculating}>
            <div class="nav-banner-sub">Off route — recalculating…</div>
          </Show>
          <Show when={!props.recalculating && props.route.steps[stepState().stepIndex + 2]}>
            {(thenStep) => (
              <div class="nav-banner-sub">Then: {thenStep().instruction}</div>
            )}
          </Show>
        </Show>
      </div>

      <div class="nav-floating-tools">
        <button
          type="button"
          class="btn"
          aria-pressed={voiceOn()}
          aria-label={voiceOn() ? "Mute voice guidance" : "Turn on voice guidance"}
          onClick={() => setVoiceOn(!voiceOn())}
        >
          {voiceOn() ? "🔊 Voice on" : "🔇 Voice"}
        </button>
        <Show when={!props.followUser}>
          <button
            type="button"
            class="btn btn-primary"
            onClick={props.onRecentre}
          >
            ◎ Recentre
          </button>
        </Show>
      </div>

      <div class="nav-bottom" role="region" aria-label="Navigation progress">
        <div class="row nav-bottom-row">
          <div>
            <strong>{formatDuration(stepState().remainingDurationS)}</strong>
            <span class="muted">
              {" "}
              · {formatDistance(progress().remainingM)} ·{" "}
              {formatArrivalTime(stepState().remainingDurationS)}
            </span>
          </div>
          <span class="spacer" />
          <button
            type="button"
            class="btn"
            aria-expanded={stepsOpen()}
            onClick={() => setStepsOpen(!stepsOpen())}
          >
            Steps
          </button>
          <button type="button" class="btn btn-bad" onClick={props.onEnd}>
            End
          </button>
        </div>

        <Show when={stepsOpen()}>
          <ol class="dir-steps-list nav-steps-drawer">
            <For each={props.route.steps.slice(stepState().stepIndex)}>
              {(s) => (
                <li class="dir-step-row">
                  <span class="dir-step-icon">
                    <ManeuverIcon type={s.maneuver} size={18} />
                  </span>
                  <span class="dir-step-text">
                    <strong>{s.instruction}</strong>
                    {s.distanceM > 0 && <span class="tiny muted"> · {formatDistance(s.distanceM)}</span>}
                  </span>
                </li>
              )}
            </For>
          </ol>
        </Show>
      </div>
    </>
  );
}
