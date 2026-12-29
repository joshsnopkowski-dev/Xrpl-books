// MIT License — Freeze, deep-freeze, MPT lock, and clawback-capability helpers

export const ACCOUNT_FLAGS = {
  lsfGlobalFreeze: 0x00400000,
  lsfNoFreeze: 0x00200000,
  lsfAllowTrustLineClawback: 0x80000000,
};

export const RIPPLE_STATE_FLAGS = {
  lsfLowFreeze: 0x00400000,
  lsfHighFreeze: 0x00800000,
  lsfLowDeepFreeze: 0x02000000,
  lsfHighDeepFreeze: 0x04000000,
};

export const MPT_ISSUANCE_FLAGS = {
  lsfMPTLocked: 0x00000001,
  lsfMPTCanLock: 0x00000002,
  lsfMPTCanClawback: 0x00000040,
};

export const MPT_TOKEN_FLAGS = {
  lsfMPTLocked: 0x00000001,
};

export function accountFlagSet(flags, bit) {
  return (Number(flags || 0) & bit) !== 0;
}

export function issuerCapabilities(accountInfo) {
  const data = accountInfo?.account_data || accountInfo || {};
  const flags = Number(data.Flags || 0);
  const named = accountInfo?.account_flags || {};
  return {
    issuer: data.Account || "",
    global_freeze: named.globalFreeze === true || accountFlagSet(flags, ACCOUNT_FLAGS.lsfGlobalFreeze),
    no_freeze: named.noFreeze === true || accountFlagSet(flags, ACCOUNT_FLAGS.lsfNoFreeze),
    clawback_enabled:
      named.allowTrustLineClawback === true ||
      accountFlagSet(flags, ACCOUNT_FLAGS.lsfAllowTrustLineClawback),
    flags_raw: flags,
  };
}

/**
 * Decode freeze state for a trust line from the holder's perspective.
 * `line` is an account_lines row; `issuerCaps` is issuerCapabilities() for the peer issuer.
 */
export function trustLineFreezeState(line, issuerCaps = {}) {
  const types = [];
  if (line?.freeze_peer) types.push("lsfFreeze");
  if (line?.deep_freeze_peer) types.push("deep_freeze");
  if (line?.freeze) types.push("holder_freeze");
  if (line?.deep_freeze) types.push("holder_deep_freeze");
  if (issuerCaps.global_freeze) types.push("global_freeze");
  return {
    frozen: types.length > 0,
    freeze_type: types.join("|"),
    clawback_enabled: Boolean(issuerCaps.clawback_enabled),
  };
}

export function rippleStateFreezeState(obj, holder, issuerCaps = {}) {
  const flags = Number(obj?.Flags || 0);
  const low = obj?.LowLimit?.issuer || "";
  const high = obj?.HighLimit?.issuer || "";
  const holderIsLow = holder === low;
  const types = [];
  if (holderIsLow) {
    if (flags & RIPPLE_STATE_FLAGS.lsfHighFreeze) types.push("lsfHighFreeze");
    if (flags & RIPPLE_STATE_FLAGS.lsfHighDeepFreeze) types.push("lsfHighDeepFreeze");
    if (flags & RIPPLE_STATE_FLAGS.lsfLowFreeze) types.push("lsfLowFreeze");
    if (flags & RIPPLE_STATE_FLAGS.lsfLowDeepFreeze) types.push("lsfLowDeepFreeze");
  } else if (holder === high) {
    if (flags & RIPPLE_STATE_FLAGS.lsfLowFreeze) types.push("lsfLowFreeze");
    if (flags & RIPPLE_STATE_FLAGS.lsfLowDeepFreeze) types.push("lsfLowDeepFreeze");
    if (flags & RIPPLE_STATE_FLAGS.lsfHighFreeze) types.push("lsfHighFreeze");
    if (flags & RIPPLE_STATE_FLAGS.lsfHighDeepFreeze) types.push("lsfHighDeepFreeze");
  }
  if (issuerCaps.global_freeze) types.push("global_freeze");
  return {
    frozen: types.length > 0,
    freeze_type: types.join("|"),
    clawback_enabled: Boolean(issuerCaps.clawback_enabled),
    flags_raw: flags,
  };
}

export function mptFreezeState(tokenObj, issuanceObj = {}) {
  const tokenFlags = Number(tokenObj?.Flags || 0);
  const issFlags = Number(issuanceObj?.Flags || 0);
  const types = [];
  if (tokenFlags & MPT_TOKEN_FLAGS.lsfMPTLocked) types.push("lsfMPTLocked");
  if (issFlags & MPT_ISSUANCE_FLAGS.lsfMPTLocked) types.push("lsfMPTLocked_issuance");
  return {
    frozen: types.length > 0,
    freeze_type: types.join("|"),
    clawback_enabled: (issFlags & MPT_ISSUANCE_FLAGS.lsfMPTCanClawback) !== 0,
    flags_raw: tokenFlags,
  };
}
