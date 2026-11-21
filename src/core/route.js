// The clock-gated router. Plain code decides where text may go; no model output is an input here.
//
//   task        before the lift                          after the lift
//   paraphrase  ON_DEVICE only (facts are MNPI)          ON_DEVICE only
//   suggest     ON_DEVICE only                           PREFER_ON_DEVICE (Nano first, cloud if it is missing)
//   polish      IN_CLOUD, placeholders + confirmed       PREFER_IN_CLOUD, full text
//   headlines   preview                                  PREFER_IN_CLOUD, full text
//
// Returns { where: 'device'|'cloud'|'none', mode, payload: 'facts'|'full'|'tokenized'|'none',
//           needsPreview, needsAck, reason, blocked? }.
export const MODES = { ON: 'ONLY_ON_DEVICE', PREFER_ON: 'PREFER_ON_DEVICE', CLOUD: 'ONLY_IN_CLOUD', PREFER_CLOUD: 'PREFER_IN_CLOUD' };

export function route({ task, hits = [], deviceVerdict = 'unknown', now, liftAt, online = true, nano = true }) {
  const lifted = now >= Date.parse(liftAt);
  const none = (blocked) => ({ where: 'none', mode: null, payload: 'none', needsPreview: false, needsAck: false, blocked, reason: blocked });

  if (task === 'paraphrase') {
    if (!nano) return none('The meaning check needs on-device AI. Nothing was sent.');
    return { where: 'device', mode: MODES.ON, payload: 'facts', needsPreview: false, needsAck: false, reason: 'Embargoed facts never leave this device.' };
  }

  if (task === 'suggest') {
    if (lifted) return { where: 'device', mode: MODES.PREFER_ON, payload: 'full', needsPreview: false, needsAck: false, reason: 'Lifted: on-device first, cloud if Nano is missing.' };
    if (!nano) return none('Local suggestions need on-device AI before the lift. Nothing was sent.');
    return { where: 'device', mode: MODES.ON, payload: 'full', needsPreview: false, needsAck: false, reason: 'Before the lift, local suggestions never fall back to the cloud.' };
  }

  if (task === 'polish' || task === 'headlines') {
    if (!online) return none('Offline. Cloud writing help needs a connection. Nothing was sent.');
    if (lifted) return { where: 'cloud', mode: MODES.PREFER_CLOUD, payload: 'full', needsPreview: false, needsAck: false, reason: 'The facts are public now. Full text may go to the cloud.' };
    return {
      where: 'cloud', mode: MODES.CLOUD, payload: 'tokenized', needsPreview: true,
      needsAck: !(nano && deviceVerdict === 'checked'),
      reason: hits.length
        ? `Before the lift: ${hits.length} flagged span${hits.length === 1 ? '' : 's'} become placeholders. You confirm the exact text first.`
        : 'Before the lift: only placeholders may leave. You confirm the exact text first.',
    };
  }
  return none(`Unknown task: ${task}`);
}
