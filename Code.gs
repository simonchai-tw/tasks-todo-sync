function initializeSafeDefaults() {
  const properties = PropertiesService.getScriptProperties();
  const defaults = {
    SYNC_LIST_DISCOVERY_MODE: PUBLIC_SETUP_DEFAULTS.SYNC_LIST_DISCOVERY_MODE,
    SYNC_ALLOW_DELETIONS: PUBLIC_SETUP_DEFAULTS.SYNC_ALLOW_DELETIONS,
    SYNC_ALLOW_LIST_DELETIONS: PUBLIC_SETUP_DEFAULTS.SYNC_ALLOW_LIST_DELETIONS,
    SYNC_ALLOW_TASK_MOVES: PUBLIC_SETUP_DEFAULTS.SYNC_ALLOW_TASK_MOVES
  };
  const missingDefaults = {};
  Object.keys(defaults).forEach(function(key) {
    const existing = properties.getProperty(key);
    // Do not silently correct a configured value. This preserves deliberate
    // overrides and leaves invalid values visible to setupStatus().
    if (existing === null || typeof existing === 'undefined') {
      missingDefaults[key] = defaults[key];
    }
  });
  // The second argument is false by design: preserve every unrelated Script
  // Property, including credentials and existing sync configuration.
  if (Object.keys(missingDefaults).length && typeof properties.setProperties === 'function') {
    properties.setProperties(missingDefaults, false);
  } else if (Object.keys(missingDefaults).length) {
    Object.keys(missingDefaults).forEach(function(key) {
      properties.setProperty(key, missingDefaults[key]);
    });
  }

  const report = {
    updatedProperties: missingDefaults,
    nextSteps: [
      {
        code: 'SETUP_STATUS',
        message: 'Run setupStatus() to check safety settings and trigger summary.'
      },
      {
        code: 'CONFIGURE_MICROSOFT_PROPERTIES',
        message: 'Use the private setup page to connect a personal Microsoft account. Script Properties are needed only for optional Advanced Entra OAuth.'
      }
    ]
  };
  if (typeof console !== 'undefined' && console && typeof console.log === 'function') {
    console.log(JSON.stringify(report, null, 2));
  }
  return report;
}

function setupStatus() {
  const properties = PropertiesService.getScriptProperties();
  const safetyDefaults = {};
  let allSafetyDefaultsCorrect = true;
  let allSafetySettingsValid = true;
  Object.keys(PUBLIC_SETUP_DEFAULTS).forEach(function(key) {
    safetyDefaults[key] = setupSafePropertyStatus_(
      properties, key, PUBLIC_SETUP_DEFAULTS[key]
    );
    if (!safetyDefaults[key].correct) allSafetyDefaultsCorrect = false;
    if (!safetyDefaults[key].valid) allSafetySettingsValid = false;
  });

  let projectTimeZone = DEFAULT_SYNC_TIME_ZONE;
  let projectTimeZoneAvailable = true;
  try {
    projectTimeZone = syncTimeZone_();
  } catch (e) {
    projectTimeZoneAvailable = false;
  }
  if (typeof projectTimeZone !== 'string' || !projectTimeZone.trim()) {
    projectTimeZone = DEFAULT_SYNC_TIME_ZONE;
    projectTimeZoneAvailable = false;
  }
  projectTimeZone = projectTimeZone.trim().slice(0, 100);

  function configured(key) {
    return String(properties.getProperty(key) || '').trim().length > 0;
  }
  const clientIdConfigured = configured('MS_CLIENT_ID');
  const clientSecretConfigured = configured('MS_CLIENT_SECRET');
  const tenantIdRaw = String(properties.getProperty('MS_TENANT_ID') || '').trim();
  const tenantIdConfigured = tenantIdRaw.length > 0;
  const usesCommonTenant = !tenantIdConfigured || tenantIdRaw.toLowerCase() === 'common';
  const alertEmailConfigured = configured('ALERT_EMAIL');
  const effectiveAlertRecipientAvailable = !!effectiveAlertRecipient_();
  const triggerStatus = setupTriggerCount_();
  const nextSteps = [];
  let microsoftMode = null;
  let microsoftModeValid = true;
  try {
    microsoftMode = resolveMicrosoftAuthMode_();
  } catch (e) {
    microsoftModeValid = false;
  }
  const personalAuthorizationPresent = personalMicrosoftAuthorizationPresent_();
  let personalAuthorizationStatus = null;
  let microsoftAuthorized = false;
  if (microsoftModeValid && microsoftMode === MS_AUTH_MODE_PERSONAL_) {
    personalAuthorizationStatus = personalAuthorizationPresent ?
      verifyStoredPersonalMicrosoftAuthorization_() : { status: 'not_started' };
    microsoftAuthorized = personalAuthorizationStatus.status === 'authorized';
  } else if (microsoftModeValid && clientIdConfigured && clientSecretConfigured &&
      typeof OAuth2 !== 'undefined') {
    try {
      microsoftAuthorized = !!microsoftService_().hasAccess();
    } catch (e) {
      microsoftAuthorized = false;
    }
  }

  if (!allSafetySettingsValid) {
    nextSteps.push({
      code: 'SAFETY_SETTINGS_MISSING_OR_INVALID',
      message: 'Set SYNC_LIST_DISCOVERY_MODE to auto or explicit and every SYNC_ALLOW_* switch to true or false, then run setupStatus() again.'
    });
  }
  if (!microsoftModeValid) {
    nextSteps.push({
      code: 'MICROSOFT_AUTH_MODE_INVALID',
      message: 'Set MS_AUTH_MODE to personal_device or advanced_entra, then run setupStatus() again.'
    });
  } else if (microsoftMode === MS_AUTH_MODE_ADVANCED_ &&
      (!clientIdConfigured || !clientSecretConfigured)) {
    nextSteps.push({
      code: 'MICROSOFT_CREDENTIALS_MISSING',
      message: 'Set MS_CLIENT_ID and MS_CLIENT_SECRET in Script Properties; this summary never shows their values.'
    });
  } else if (microsoftMode === MS_AUTH_MODE_PERSONAL_ && !personalAuthorizationPresent) {
    nextSteps.push({
      code: 'MICROSOFT_PERSONAL_AUTH_REQUIRED',
      message: 'Connect a personal Microsoft account with the setup wizard or run startAuthorization().'
    });
  } else if (!microsoftAuthorized) {
    nextSteps.push({
      code: microsoftMode === MS_AUTH_MODE_ADVANCED_ ?
        'MICROSOFT_ADVANCED_AUTH_REQUIRED' : 'MICROSOFT_PERSONAL_AUTH_REQUIRED',
      message: 'Microsoft authorization is not ready; run startAuthorization().'
    });
  }
  if (microsoftMode === MS_AUTH_MODE_ADVANCED_ && !tenantIdConfigured) {
    nextSteps.push({
      code: 'MS_TENANT_DEFAULT_COMMON',
      message: 'MS_TENANT_ID is not set; common will be used.'
    });
  }
  if (!effectiveAlertRecipientAvailable) {
    nextSteps.push({
      code: 'ALERT_RECIPIENT_UNAVAILABLE',
      message: 'The effective Google account email is unavailable; set ALERT_EMAIL to receive notifications.'
    });
  }
  if (!triggerStatus.available) {
    nextSteps.push({
      code: 'SYNC_TRIGGER_STATUS_UNAVAILABLE',
      message: 'The syncAll trigger count is unavailable; run setupStatus() again from the Apps Script project.'
    });
  } else if (triggerStatus.count === 0) {
    nextSteps.push({
      code: 'SYNC_TRIGGER_MISSING',
      message: 'No syncAll trigger was found; verify settings, then run createTrigger().'
    });
  } else if (triggerStatus.count > 1) {
    nextSteps.push({
      code: 'SYNC_TRIGGER_DUPLICATE',
      message: 'Multiple syncAll triggers were found; keep only the intended number.'
    });
  }
  if (!projectTimeZoneAvailable) {
    nextSteps.push({
      code: 'PROJECT_TIMEZONE_FALLBACK',
      message: 'The project time zone is unavailable; this summary uses the Asia/Taipei fallback.'
    });
  }
  if (!nextSteps.length) {
    nextSteps.push({
      code: 'SETUP_SUMMARY_READY',
      message: 'The safety summary and Microsoft authorization are ready.'
    });
  }

  const report = {
    projectTimeZone: projectTimeZone,
    safetyDefaults: safetyDefaults,
    allSafetyDefaultsCorrect: allSafetyDefaultsCorrect,
    allSafetySettingsValid: allSafetySettingsValid,
    microsoft: {
      mode: microsoftModeValid ? microsoftMode : 'invalid',
      configured: microsoftMode === MS_AUTH_MODE_PERSONAL_ ? true :
        (clientIdConfigured && clientSecretConfigured),
      authorized: microsoftAuthorized,
      reauthorizationRequired: microsoftModeValid && !microsoftAuthorized,
      authorizationStatus: personalAuthorizationStatus ?
        personalAuthorizationStatus.status : undefined
    },
    credentials: {
      msClientIdPresent: clientIdConfigured,
      msClientSecretPresent: clientSecretConfigured,
      msTenantIdPresent: tenantIdConfigured,
      usesCommonTenant: usesCommonTenant,
      alertEmailPresent: alertEmailConfigured,
      effectiveAlertRecipientAvailable: effectiveAlertRecipientAvailable
    },
    syncAllTriggerCount: triggerStatus.count,
    nextSteps: nextSteps
  };
  if (typeof console !== 'undefined' && console && typeof console.log === 'function') {
    console.log(JSON.stringify(report, null, 2));
  }
  return report;
}

function configureSync(config) {
  throw new Error(
    'CONFIGURE_SYNC_DEPRECATED: configureSync() no longer accepts secrets. ' +
    'Set MS_CLIENT_ID, MS_CLIENT_SECRET, and MS_TENANT_ID directly in Script Properties. ' +
    'ALERT_EMAIL is an optional recipient override.'
  );
}

function listGoogleTaskLists() {
  initializeExecutionBudget_();
  const safety = getSafetyConfig_();
  const configured = {};
  safety.googleListIds.forEach(function(id) { configured[id] = true; });
  const lists = providerGetLists_('google').map(function(list) {
    return {
      id: list.id,
      title: list.title || '(Untitled list)',
      selected: isAutoDiscoveryMode_(safety)
        ? isAutoEligibleGoogleList_(list, safety)
        : !!configured[list.id]
    };
  });
  console.log(JSON.stringify({
    lists: lists,
    listDiscoveryMode: safety.listDiscoveryMode,
    configuredGoogleListIds: safety.googleListIds,
    note: isAutoDiscoveryMode_(safety)
      ? 'Auto mode syncs every regular Google list with selected=true; excluded names are controlled by SYNC_EXCLUDED_LIST_NAMES.'
      : 'Add the IDs to sync to Script Property SYNC_GOOGLE_LIST_IDS; separate multiple IDs with commas.'
  }, null, 2));
  // The wizard's bootstrap confirmation card resolves list titles from this
  // return value; without it the card silently degraded to raw IDs.
  return lists;
}

function listMicrosoftTaskLists() {
  initializeExecutionBudget_();
  const safety = getSafetyConfig_();
  const lists = providerGetLists_('microsoft').map(function(list) {
    return {
      id: list.id,
      title: list.displayName || '(Untitled list)',
      isOwner: list.isOwner === true,
      isShared: list.isShared === true,
      wellknownListName: list.wellknownListName || null,
      autoEligible: isAutoEligibleMicrosoftList_(list, safety)
    };
  });
  console.log(JSON.stringify({
    lists: lists,
    listDiscoveryMode: safety.listDiscoveryMode,
    note: isAutoDiscoveryMode_(safety)
      ? 'Auto mode syncs only owned, non-shared regular lists with autoEligible=true; Flagged Emails and excluded names are not synced.'
      : 'Write only existing list IDs to SYNC_LIST_PAIRS_JSON; do not infer IDs from titles or share a public ID list.'
  }, null, 2));
  return lists;
}

function validateConfiguredListPairs() {
  initializeExecutionBudget_();
  return withGlobalLock_(function() {
    const safety = getSafetyConfig_();
    requireExplicitListPairMode_(safety);
    requireSyncAllowlist_(safety);
    if (safety.allowDeletions) {
      throw new Error('SYNC_PAIR_DELETIONS_MUST_BE_FALSE: Set SYNC_ALLOW_DELETIONS to false before the initial pairing.');
    }
    const config = getConfiguredListPairs_(safety, true);
    const loaded = loadStateForInspection_();
    if (loaded.corrupt) {
      throw new Error('STATE_CORRUPT: State exists but cannot be read; applying list pairs is blocked.');
    }
    const details = validateConfiguredListPairInventory_(config.pairs, providerGetLists_('google'), providerGetLists_('microsoft'));
    const statuses = validateConfiguredListPairState_(config.pairs, loaded.state);
    const statusByGoogle = {};
    statuses.forEach(function(item) { statusByGoogle[item.googleListId] = item.status; });
    details.forEach(function(item) { item.status = statusByGoogle[item.googleListId]; });
    const report = {
      ok: true,
      pairs: details,
      deletionsEnabled: safety.allowDeletions,
      note: 'Validation only; no sync state was changed and no lists or tasks were created, updated, or deleted.'
    };
    console.log(JSON.stringify(report, null, 2));
    return report;
  });
}

function applyConfiguredListPairs() {
  initializeExecutionBudget_();
  return withGlobalLock_(function() {
    assertNoActiveSyncRoundFence_('SYNC_PAIR_APPLY');
    const safety = getSafetyConfig_();
    requireExplicitListPairMode_(safety);
    requireSyncAllowlist_(safety);
    if (safety.allowDeletions) {
      throw new Error('SYNC_PAIR_DELETIONS_MUST_BE_FALSE: Set SYNC_ALLOW_DELETIONS to false before the initial pairing.');
    }
    const config = getConfiguredListPairs_(safety, true);
    const state = loadStateForSync_();
    assertNoAnyDeletionJournals_(state, 'SYNC_PAIR_APPLY');
    const details = validateConfiguredListPairInventory_(config.pairs, providerGetLists_('google'), providerGetLists_('microsoft'));
    validateConfiguredListPairState_(config.pairs, state);

    let applied = 0;
    config.pairs.forEach(function(pair) {
      if (state.listMap[pair.googleListId] === pair.microsoftListId) return;
      state.listMap[pair.googleListId] = pair.microsoftListId;
      applied += 1;
    });
    if (applied) saveState_(state);

    const report = {
      ok: true,
      applied: applied,
      alreadyApplied: config.pairs.length - applied,
      pairs: details,
      deletionsEnabled: safety.allowDeletions,
      note: 'Only listMap was updated; no cloud lists or tasks were created, updated, or deleted. Next, run dryRunReport().'
    };
    console.log(JSON.stringify(report, null, 2));
    return report;
  });
}

function adoptExistingListMappingsAsConfiguredPairs() {
  initializeExecutionBudget_();
  return withGlobalLock_(function() {
    assertNoActiveSyncRoundFence_('SYNC_PAIR_ADOPT');
    const safety = getSafetyConfig_();
    requireExplicitListPairMode_(safety);
    requireSyncAllowlist_(safety);
    if (safety.allowDeletions) {
      throw new Error(
        'SYNC_PAIR_DELETIONS_MUST_BE_FALSE: Set SYNC_ALLOW_DELETIONS to false before adopting existing mappings.'
      );
    }

    const loaded = loadStateForInspection_();
    if (loaded.corrupt) {
      throw new Error('STATE_CORRUPT: State exists but cannot be read; adopting existing mappings is blocked.');
    }
    const pairs = buildConfiguredPairsFromExistingMappings_(loaded.state, safety);
    const details = validateConfiguredListPairInventory_(pairs, providerGetLists_('google'), providerGetLists_('microsoft'));
    const statuses = validateConfiguredListPairState_(pairs, loaded.state);
    const statusByGoogle = {};
    statuses.forEach(function(item) { statusByGoogle[item.googleListId] = item.status; });
    details.forEach(function(item) { item.status = statusByGoogle[item.googleListId]; });

    const properties = PropertiesService.getScriptProperties();
    const existingValue = properties.getProperty('SYNC_LIST_PAIRS_JSON');
    const hasExistingProperty = existingValue !== null;
    const existingRaw = String(existingValue || '').trim();
    let changed = false;
    if (hasExistingProperty) {
      let existingConfig;
      try {
        existingConfig = parseConfiguredListPairs_(existingRaw, safety, true);
      } catch (e) {
        throw new Error(
          'SYNC_PAIR_ADOPT_PROPERTY_CONFLICT: Existing SYNC_LIST_PAIRS_JSON cannot be validated; overwrite refused.' +
          e.message
        );
      }
      if (!configuredListPairsEquivalent_(existingConfig.pairs, pairs)) {
        throw new Error(
          'SYNC_PAIR_ADOPT_PROPERTY_CONFLICT: Existing SYNC_LIST_PAIRS_JSON differs from the current listMap; overwrite refused.'
        );
      }
    } else {
      properties.setProperty('SYNC_LIST_PAIRS_JSON', JSON.stringify(pairs));
      changed = true;
    }

    const report = {
      ok: true,
      changed: changed,
      status: changed ? 'CONFIG_CREATED' : 'ALREADY_CONFIGURED',
      pairs: details,
      deletionsEnabled: safety.allowDeletions,
      note: changed
        ? 'SYNC_LIST_PAIRS_JSON was created only from the existing listMap; no sync state or cloud lists or tasks were changed.'
        : 'Existing SYNC_LIST_PAIRS_JSON matches listMap; no writes were made.'
    };
    console.log(JSON.stringify(report, null, 2));
    return report;
  });
}

function showRedirectUri() {
  initializeExecutionBudget_();
  // This helper belongs to Advanced BYO Entra setup. Personal Device Flow
  // deliberately has no redirect URI.
  console.log(microsoftService_().getRedirectUri());
}

function startAuthorization() {
  initializeExecutionBudget_();
  if (resolveMicrosoftAuthMode_() === MS_AUTH_MODE_PERSONAL_) {
    const session = beginPersonalMicrosoftAuth_();
    if (session.status === 'authorized') {
      console.log('[Auth] Valid personal Microsoft authorization already exists.');
      return session;
    }
    if (session.status === 'verification_required') {
      return verifyStoredPersonalMicrosoftAuthorization_();
    }
    if (session.status === 'verification_failed') {
      return session;
    }
    console.log('[Auth] Personal Microsoft device authorization started. Complete sign-in using the returned session or the private Setup web app.');
    return session;
  }
  return startAdvancedAuthorization();
}

function startAdvancedAuthorization() {
  initializeExecutionBudget_();
  const service = microsoftService_();
  if (service.hasAccess()) {
    console.log('[Auth] Valid authorization already exists.');
    return { status: 'authorized', mode: MS_AUTH_MODE_ADVANCED_ };
  }
  const authorizationUrl = service.getAuthorizationUrl();
  console.log('[Auth] Advanced Microsoft authorization is pending. Open the returned authorizationUrl to complete sign-in.');
  return { status: 'pending', mode: MS_AUTH_MODE_ADVANCED_, authorizationUrl: authorizationUrl };
}

function authCallback(request) {
  initializeExecutionBudget_();
  const ok = microsoftService_().handleCallback(request);
  if (ok) {
    PropertiesService.getScriptProperties().setProperty(
      MS_AUTH_MODE_PROPERTY_, MS_AUTH_MODE_ADVANCED_
    );
    clearPersonalMicrosoftAccessToken_(PropertiesService.getUserProperties());
  }
  return HtmlService.createHtmlOutput(ok
    ? '<h2 style="color:green;font-family:sans-serif">Authorization successful. You may close this page.</h2>'
    : '<h2 style="color:red;font-family:sans-serif">Authorization failed. Check the Apps Script log.</h2>');
}

function resetMicrosoftAuthorization() {
  initializeExecutionBudget_();
  const auth = microsoftAuth_();
  auth.reset();
  console.log('[Auth] Active Microsoft authorization cleared for mode ' + auth.mode + '.');
}

function beginPersonalMicrosoftAuthorization() {
  initializeExecutionBudget_();
  return beginPersonalMicrosoftAuth_();
}

function pollPersonalMicrosoftAuthorization() {
  initializeExecutionBudget_();
  return pollPersonalMicrosoftAuth_();
}

function personalMicrosoftAuthorizationStatus() {
  initializeExecutionBudget_();
  if (resolveMicrosoftAuthMode_() === MS_AUTH_MODE_PERSONAL_) {
    if (personalMicrosoftTokensPresent_()) return verifyStoredPersonalMicrosoftAuthorization_();
  }
  return personalMicrosoftDeviceSessionStatus_();
}

function cancelPersonalMicrosoftAuthorization() {
  initializeExecutionBudget_();
  const properties = PropertiesService.getUserProperties();
  const raw = properties.getProperty(MS_PERSONAL_DEVICE_SESSION_KEY_);
  const session = parsePersonalDeviceSession_(
    raw
  );
  if (!session) {
    if (raw) properties.deleteProperty(MS_PERSONAL_DEVICE_SESSION_KEY_);
    clearPersonalMicrosoftModeSwitchApproval_();
    return {
      status: 'not_started',
      messageCode: 'CANCEL_ONLY_STOPS_LOCAL_POLLING'
    };
  }
  discardPersonalMicrosoftDeviceSession_(properties, session);
  return { status: 'cancelled', messageCode: 'CANCEL_ONLY_STOPS_LOCAL_POLLING' };
}

function forgetPersonalMicrosoftAuthorization() {
  initializeExecutionBudget_();
  clearPersonalMicrosoftTokens_();
  console.log('[Auth] Personal Microsoft authorization cleared; Advanced Entra properties were preserved.');
  return { status: 'cleared' };
}

function setupWizardBeginPersonalAuthorization() {
  initializeExecutionBudget_();
  return setupWizardPersonalAuthView_(beginPersonalMicrosoftAuth_());
}

function setupWizardConfirmPersonalAuthorization() {
  initializeExecutionBudget_();
  confirmPersonalMicrosoftModeSwitch_();
  return setupWizardPersonalAuthView_(beginPersonalMicrosoftAuth_());
}

function setupWizardVerifyPersonalAuthorization() {
  initializeExecutionBudget_();
  return setupWizardPersonalAuthView_(verifyStoredPersonalMicrosoftAuthorization_());
}

function setupWizardPollPersonalAuthorization() {
  initializeExecutionBudget_();
  return setupWizardPersonalAuthView_(pollPersonalMicrosoftAuth_());
}

function setupWizardPersonalAuthorizationStatus() {
  initializeExecutionBudget_();
  let result;
  const mode = resolveMicrosoftAuthMode_();
  const session = personalMicrosoftDeviceSessionStatus_();
  if (session.status === 'pending') {
    result = Object.assign({}, session, { mode: mode });
  } else if (mode === MS_AUTH_MODE_ADVANCED_) {
    result = { status: 'advanced', mode: mode };
  } else if (personalMicrosoftTokensPresent_()) {
    // This endpoint is called on initial setup-page load.  Probe Graph once
    // instead of trusting a durable marker forever, so revoked consent and
    // invalid tokens cannot be presented as a connected account.
    result = Object.assign({}, verifyStoredPersonalMicrosoftAuthorization_(), {
      mode: mode
    });
  } else {
    result = Object.assign({}, session, { mode: mode });
  }
  return setupWizardPersonalAuthView_(result);
}

function setupWizardCancelPersonalAuthorization() {
  return setupWizardPersonalAuthView_(cancelPersonalMicrosoftAuthorization());
}

function setupWizardForgetPersonalAuthorization() {
  return setupWizardPersonalAuthView_(forgetPersonalMicrosoftAuthorization());
}

// Google-side readiness. Idempotent; safe to call on every wizard visit.
function setupWizardPrepareGoogle() {
  initializeExecutionBudget_();
  const defaultsReport = initializeSafeDefaults();
  const status = setupStatus();
  // Informational notes stay visible in setupStatus() but never block the
  // wizard: personal-mode Microsoft sign-in is the next wizard step, while the
  // common-tenant and alert-recipient hints are optional by design.
  const informationalCodes = {
    SETUP_SUMMARY_READY: true,
    MS_TENANT_DEFAULT_COMMON: true,
    ALERT_RECIPIENT_UNAVAILABLE: true,
    MICROSOFT_PERSONAL_AUTH_REQUIRED: true,
    MICROSOFT_CREDENTIALS_MISSING: true,
    SYNC_TRIGGER_STATUS_UNAVAILABLE: true,
    SYNC_TRIGGER_MISSING: true
  };
  const blockingSteps = (status.nextSteps || [])
    .filter(function(step) { return !informationalCodes[step.code]; })
    .map(function(step) { return { code: String(step.code).slice(0, 80), message: String(step.message).slice(0, 300) }; });
  return {
    ok: status.allSafetySettingsValid === true && blockingSteps.length === 0,
    projectTimeZone: String(status.projectTimeZone || '').slice(0, 100),
    safetyValid: status.allSafetySettingsValid === true,
    appliedDefaults: Object.keys(defaultsReport.updatedProperties || {}),
    syncAllTriggerCount: Number(status.syncAllTriggerCount) || 0,
    blockingSteps: blockingSteps
  };
}

// Lightweight state for a returning visitor opening the private setup page.
// Read-only view of state.bootstrap for the web wizard.  List titles are
// resolved best-effort so the confirmation card can show names; on any
// inventory failure the raw IDs are shown instead.  Never mutates state.
function setupWizardBootstrapView_(state) {
  const bs = state && state.bootstrap;
  if (!bs || typeof bs !== 'object') return null;
  const plan = bs.plan && typeof bs.plan === 'object' ? bs.plan : null;
  const pairs = plan && Array.isArray(plan.pairs) ? plan.pairs : [];
  const gTitles = {}, mTitles = {};
  if (pairs.length) {
    try {
      (listGoogleTaskLists() || []).forEach(function(list) {
        if (list && list.id) gTitles[list.id] = list.title || list.name || null;
      });
    } catch (error) { /* fall back to raw IDs */ }
    try {
      (listMicrosoftTaskLists() || []).forEach(function(list) {
        if (list && list.id) mTitles[list.id] = list.displayName || list.title || list.name || null;
      });
    } catch (error) { /* fall back to raw IDs */ }
  }
  return {
    status: String(bs.status || 'pending'),
    adoptedCount: Number(bs.adoptedCount || 0),
    confirmedAt: bs.confirmedAt || null,
    needsConfirmation: bs.status === 'awaitingConfirmation',
    pendingCreates: plan ? Number(plan.pendingCreates || 0) : 0,
    pairs: pairs.map(function(pair) {
      return {
        gListId: pair.gListId || null,
        msListId: pair.msListId || null,
        gListTitle: gTitles[pair.gListId] || null,
        msListTitle: mTitles[pair.msListId] || null,
        adopted: Number(pair.adopted || 0),
        googleOnly: Number(pair.googleOnly || 0),
        microsoftOnly: Number(pair.microsoftOnly || 0)
      };
    })
  };
}

// Fail-closed release of the cold-start creation gate.  The wizard shows the
// adoption plan first (setupWizardOverview -> bootstrap); only this explicit
// call lets syncAll create the remaining one-sided tasks.
function setupWizardConfirmBootstrap() {
  initializeExecutionBudget_();
  const released = withGlobalLock_(function() {
    const state = loadStateForSync_();
    const bs = state.bootstrap;
    if (!bs || bs.status !== 'awaitingConfirmation') {
      return { ok: false, status: bs ? bs.status : null,
        error: 'Bootstrap is not awaiting confirmation.' };
    }
    bs.status = 'done';
    bs.confirmedAt = new Date().toISOString();
    normalizeState_(state);
    persistSyncState_(state);
    return { ok: true, status: bs.status, confirmedAt: bs.confirmedAt };
  });
  if (!released) {
    return { ok: false, error: 'A sync round is running; try again in a moment.' };
  }
  return released;
}

function setupWizardOverview() {
  initializeExecutionBudget_();
  const trigger = setupTriggerCount_();
  const properties = PropertiesService.getScriptProperties();
  let lastSuccessfulSyncAt = null;
  let bootstrap = null;
  try {
    const loaded = loadStateForInspection_();
    if (!loaded.corrupt && loaded.state) {
      if (loaded.state.health) {
        lastSuccessfulSyncAt = loaded.state.health.lastSuccessfulSyncAt || null;
      }
      bootstrap = setupWizardBootstrapView_(loaded.state);
    }
  } catch (error) {
    lastSuccessfulSyncAt = null;
    bootstrap = null;
  }
  return {
    microsoft: setupWizardPersonalAuthorizationStatus(),
    triggerAvailable: trigger.available,
    triggerCount: trigger.count,
    intervalMinutes: SYNC_TRIGGER_INTERVAL_MINUTES,
    lastSuccessfulSyncAt,
    bootstrap,
    health: readLastWizardHealth_(),
    preferences: {
      calendarProjectionEnabled: scriptBooleanProperty_(
        properties,
        'SYNC_CALENDAR_PROJECTION',
        DEFAULT_SYNC_CALENDAR_PROJECTION
      ),
      calendarReminderEnabled: scriptBooleanProperty_(
        properties,
        'SYNC_CALENDAR_PROJECTION_REMINDER',
        DEFAULT_SYNC_CALENDAR_PROJECTION_REMINDER
      ),
      calendarIntakeEnabled: scriptBooleanProperty_(
        properties,
        'SYNC_CALENDAR_INTAKE',
        DEFAULT_SYNC_CALENDAR_INTAKE
      ),
      timeBadgeEnabled: scriptBooleanProperty_(
        properties,
        'SYNC_TIME_BADGE',
        DEFAULT_SYNC_TIME_BADGE
      ),
      completedRetentionDays: wizardRetentionDays_(properties),
      completedRetentionMode: wizardRetentionMode_(properties),
      alertEmail: String(properties.getProperty('ALERT_EMAIL') || '').trim()
    }
  };
}

// The retention knob is validated by retention.gs (bounded 14..N, default 90).
// The wizard reports the effective value so the UI never shows a number the
// engine would silently clamp.
function wizardRetentionDays_(properties) {
  const raw = String(properties.getProperty('SYNC_COMPLETED_RETENTION_DAYS') || '').trim();
  if (!raw) return DEFAULT_COMPLETED_RETENTION_DAYS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return DEFAULT_COMPLETED_RETENTION_DAYS;
  const rounded = Math.floor(parsed);
  return rounded < MIN_COMPLETED_RETENTION_DAYS ? MIN_COMPLETED_RETENTION_DAYS : rounded;
}

function wizardRetentionMode_(properties) {
  const raw = String(properties.getProperty('SYNC_COMPLETED_RETENTION_MODE') || '')
    .trim().toUpperCase();
  if (!raw) return DEFAULT_COMPLETED_RETENTION_MODE;
  return raw === COMPLETED_RETENTION_MODE_PURGE ? COMPLETED_RETENTION_MODE_PURGE : 'OFF';
}

function setupWizardSavePreferences(input) {
  initializeExecutionBudget_();
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Preferences input must be an object.');
  }
  const properties = PropertiesService.getScriptProperties();
  const allowedKeys = [
    'calendarProjectionEnabled',
    'calendarReminderEnabled',
    'calendarIntakeEnabled',
    'timeBadgeEnabled',
    'completedRetentionDays',
    'completedRetentionMode',
    'alertEmail'
  ];
  Object.keys(input).forEach(function(key) {
    if (!allowedKeys.includes(key)) {
      throw new Error('Unsupported preference: ' + String(key).slice(0, 40));
    }
  });

  if (Object.prototype.hasOwnProperty.call(input, 'calendarProjectionEnabled')) {
    if (typeof input.calendarProjectionEnabled !== 'boolean') {
      throw new Error('calendarProjectionEnabled must be a boolean.');
    }
    properties.setProperty('SYNC_CALENDAR_PROJECTION', String(input.calendarProjectionEnabled));
  }
  if (Object.prototype.hasOwnProperty.call(input, 'calendarReminderEnabled')) {
    if (typeof input.calendarReminderEnabled !== 'boolean') {
      throw new Error('calendarReminderEnabled must be a boolean.');
    }
    properties.setProperty(
      'SYNC_CALENDAR_PROJECTION_REMINDER',
      String(input.calendarReminderEnabled)
    );
  }
  if (Object.prototype.hasOwnProperty.call(input, 'calendarIntakeEnabled')) {
    if (typeof input.calendarIntakeEnabled !== 'boolean') {
      throw new Error('calendarIntakeEnabled must be a boolean.');
    }
    properties.setProperty('SYNC_CALENDAR_INTAKE', String(input.calendarIntakeEnabled));
  }
  if (Object.prototype.hasOwnProperty.call(input, 'timeBadgeEnabled')) {
    if (typeof input.timeBadgeEnabled !== 'boolean') {
      throw new Error('timeBadgeEnabled must be a boolean.');
    }
    properties.setProperty('SYNC_TIME_BADGE', String(input.timeBadgeEnabled));
  }
  if (Object.prototype.hasOwnProperty.call(input, 'completedRetentionDays')) {
    const days = Number(input.completedRetentionDays);
    if (!Number.isFinite(days) || Math.floor(days) !== days) {
      throw new Error('completedRetentionDays must be a whole number.');
    }
    if (days < MIN_COMPLETED_RETENTION_DAYS) {
      throw new Error(
        'completedRetentionDays must be at least ' + MIN_COMPLETED_RETENTION_DAYS + '.'
      );
    }
    if (days > WIZARD_RETENTION_DAYS_MAX_) {
      throw new Error(
        'completedRetentionDays must be at most ' + WIZARD_RETENTION_DAYS_MAX_ + '.'
      );
    }
    properties.setProperty('SYNC_COMPLETED_RETENTION_DAYS', String(days));
  }
  if (Object.prototype.hasOwnProperty.call(input, 'completedRetentionMode')) {
    const mode = String(input.completedRetentionMode || '').trim().toUpperCase();
    if (mode !== COMPLETED_RETENTION_MODE_PURGE && mode !== 'OFF') {
      throw new Error(
        'completedRetentionMode must be ' + COMPLETED_RETENTION_MODE_PURGE + ' or OFF.'
      );
    }
    properties.setProperty('SYNC_COMPLETED_RETENTION_MODE', mode);
  }
  if (Object.prototype.hasOwnProperty.call(input, 'alertEmail')) {
    const alertEmail = String(input.alertEmail || '').trim().slice(0, 254);
    if (alertEmail) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(alertEmail)) {
        throw new Error('ALERT_EMAIL must be a valid email address or blank.');
      }
      properties.setProperty('ALERT_EMAIL', alertEmail);
    } else {
      properties.deleteProperty('ALERT_EMAIL');
    }
  }

  return setupWizardOverview().preferences;
}

function scriptBooleanProperty_(properties, key, defaultValue) {
  const raw = String(properties.getProperty(key) || '').trim().toLowerCase();
  if (!raw) return defaultValue === true;
  if (raw !== 'true' && raw !== 'false') {
    throw new Error(key + ' must be true or false.');
  }
  return raw === 'true';
}

// Step 3 of the wizard: after Microsoft is verified, validate, schedule, and
// health-check in one server round trip. Every stage is idempotent.
function setupWizardFinalize() {
  initializeExecutionBudget_();
  const checks = [];
  function record(key, label, ok, detail) {
    checks.push({
      key: String(key).slice(0, 40),
      label: String(label).slice(0, 120),
      ok: ok === true,
      detail: String(detail === undefined || detail === null ? '' : detail).slice(0, 300)
    });
  }

  const microsoft = setupWizardPersonalAuthorizationStatus();
  const microsoftReady = microsoft.status === 'authorized' && microsoft.verified === true;
  record('microsoft', 'Microsoft To Do connected', microsoftReady,
    microsoftReady ? 'Verified against Microsoft Graph.' : 'Finish the Microsoft sign-in step first.');
  if (!microsoftReady) return { ok: false, checks: checks, health: null };

  let status;
  try {
    initializeSafeDefaults();
    status = setupStatus();
    record('safeDefaults', 'Safe defaults applied', status.allSafetySettingsValid === true,
      status.allSafetySettingsValid === true
        ? 'List discovery and guarded-operation switches are valid.'
        : 'At least one Script Property is invalid; open setupStatus() for details.');
  } catch (error) {
    record('safeDefaults', 'Safe defaults applied', false, error);
    return { ok: false, checks: checks, health: null };
  }

  let dryRunOk = false;
  try {
    const report = dryRunReport();
    // Read every field the check below depends on BEFORE declaring the preview
    // a success: dryRunReport() returns null when the script lock is held by
    // another round (Code.gs LOCK_HELD path), and dereferencing that null used
    // to throw into the catch with dryRunOk already true — otherwise the wizard
    // could create a trigger on top of a preview it never actually saw.
    const warningCount = Array.isArray(report.warnings) ? report.warnings.length : 0;
    const pendingMoveCount = Array.isArray(report.pendingMoves) ? report.pendingMoves.length : 0;
    dryRunOk = true;
    record('dryRun', 'Read-only sync preview', true,
      warningCount === 0
        ? 'The read-only inventory reported no warnings.'
        : warningCount + ' warning(s)' + (pendingMoveCount ? ' and ' + pendingMoveCount + ' pending move(s)' : '') +
          '. Scheduling continues; inspect dryRunReport() if this is unexpected.');
  } catch (error) {
    record('dryRun', 'Read-only sync preview', false, error);
  }

  if (dryRunOk) {
    try {
      createTrigger();
      const after = setupTriggerCount_();
      record('trigger', 'Sync schedule created', after.count === 1,
        after.available ? after.count + ' syncAll trigger(s) exist.' : 'Trigger status is unavailable.');
    } catch (error) {
      record('trigger', 'Sync schedule created', false, error);
    }
  } else {
    // A failed read-only preview means the engine cannot yet enumerate both
    // sides; scheduling on top of that starts rounds that will keep failing.
    // Fix the reported issue, then run setupWizardFinalize() again.
    record('trigger', 'Sync schedule created', false,
      'The read-only preview failed, so no schedule was created. Resolve the dry-run failure above, then run setupWizardFinalize() again.');
  }

  let boundedHealth = null;
  try {
    boundedHealth = boundedWizardHealth_(healthCheck());
    record('health', 'Health check passed', boundedHealth.ok,
      boundedHealth.ok ? 'No open issues.' : boundedHealth.issues.join(' | '));
  } catch (error) {
    boundedHealth = { ok: false, issueCount: 1, issues: [boundedWizardErrorText_(error)] };
    record('health', 'Health check passed', false, boundedWizardErrorText_(error));
  }
  writeLastWizardHealth_(boundedHealth);

  return {
    ok: checks.every(function(check) { return check.ok; }),
    checks: checks,
    health: boundedHealth
  };
}

// Optional final action: run one sync round immediately instead of waiting for
// the first scheduled trigger. Returned data is deliberately content-free.
function setupWizardRunFirstSync() {
  initializeExecutionBudget_();
  const microsoft = setupWizardPersonalAuthorizationStatus();
  if (!(microsoft.status === 'authorized' && microsoft.verified === true)) {
    return { ok: false, detail: 'Connect Microsoft before running the first sync.' };
  }
  try {
    syncAll();
    return { ok: true, ranAt: new Date().toISOString() };
  } catch (error) {
    return { ok: false, detail: boundedWizardErrorText_(error) };
  }
}

/* ---------------------------------------------------------------------------
 * Web app JSON API.
 *
 * The desktop companion reads status and pushes commands over HTTP instead of
 * the Apps Script API's scripts.run: scripts.run requires the project to be
 * deployed with an API-executable entry point (manifest executionApi) plus a
 * shared standard Cloud project, and neither exists in this product's
 * deployments -- measured 2026-10-07, `clasp run-function` failed with
 * "reading from storage ... NOT_FOUND" on every project we tried, while the
 * same project executed fine through the web app URL.
 *
 * Contract (v1):
 *   - Every machine call returns a JSON envelope:
 *       { ok: true,  action, result }  or
 *       { ok: false, action, error: { code, message } }
 *   - Unknown or missing actions are rejected with UNKNOWN_ACTION /
 *     MISSING_ACTION; the whitelist below is the whole surface.
 *   - doGet with ?action=... serves the read-only actions only (handy for
 *     manual probes); without ?action it serves the human wizard page,
 *     unchanged.  Anything with side effects is POST-only: a GET carries the
 *     user's Google cookie, so any page that learned the deployment URL could
 *     otherwise make the user's browser trigger a sync or a batch release
 *     (advisory review 2026-10-13, §3.10).  Nothing is lost by this: the
 *     companion client has always used POST.
 *   - doPost takes { action, params } as a JSON body.
 *   - google.script.run from the wizard page is untouched.
 * ------------------------------------------------------------------------- */
var WEB_APP_API_VERSION = 1;

/* Actions safe to answer over GET: they read state and provider snapshots
 * but never write.  Everything else must arrive as a POST. */
var WEB_APP_READONLY_ACTIONS = {
  webAppHandshake: true,
  setupWizardOverview: true,
  previewTaskCreateBatchRelease: true
};

var WEB_APP_ACTIONS = {
  webAppHandshake: function () {
    return { apiVersion: WEB_APP_API_VERSION, serverTime: new Date().toISOString() };
  },
  setupWizardOverview: function () {
    return setupWizardOverview();
  },
  setupWizardSavePreferences: function (params) {
    // The companion sends the positional argument list it used to hand to
    // clasp run-function: [input]. Accept that shape and the plain object.
    const input = Array.isArray(params) ? params[0] : (params && params.input);
    return setupWizardSavePreferences(input);
  },
  syncAll: function () {
    return syncAll();
  },
  previewTaskCreateBatchRelease: function () {
    return previewTaskCreateBatchRelease();
  },
  applyTaskCreateBatchRelease: function (params) {
    return applyTaskCreateBatchRelease(params);
  }
};

function dispatchWebAppAction_(action, params, method) {
  if (!action) {
    return { ok: false, error: { code: 'MISSING_ACTION', message: 'Provide an action name.' } };
  }
  if (!Object.prototype.hasOwnProperty.call(WEB_APP_ACTIONS, action)) {
    return { ok: false, action: action, error: { code: 'UNKNOWN_ACTION', message: 'Action is not in the web app whitelist: ' + action } };
  }
  if (method === 'GET' && !Object.prototype.hasOwnProperty.call(WEB_APP_READONLY_ACTIONS, action)) {
    return {
      ok: false, action: action,
      error: {
        code: 'POST_REQUIRED',
        message: 'Action "' + action + '" has side effects and is POST-only. ' +
          'Send it as a POST with a JSON body: {"action":"' + action + '","params":{}}.'
      }
    };
  }
  try {
    return { ok: true, action: action, apiVersion: WEB_APP_API_VERSION, result: WEB_APP_ACTIONS[action](params) };
  } catch (error) {
    return { ok: false, action: action, error: classifyWebAppError_(error) };
  }
}

function classifyWebAppError_(error) {
  const message = boundedWizardErrorText_(error);
  if (/authoriz/i.test(message)) {
    return { code: 'AUTHORIZATION_REQUIRED', message: message };
  }
  return { code: 'EXECUTION_ERROR', message: message };
}

function webAppJsonResponse_(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  const params = (e && e.parameter) || {};
  if (params.action) {
    return webAppJsonResponse_(dispatchWebAppAction_(params.action, params, 'GET'));
  }
  return HtmlService.createHtmlOutputFromFile('Setup')
    .setTitle('Tasks-ToDo-Sync Setup')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

function doPost(e) {
  const contentType = String((e && e.postData && e.postData.type) || '').toLowerCase();
  if (contentType.indexOf('application/json') === -1) {
    return webAppJsonResponse_({
      ok: false,
      error: { code: 'BAD_REQUEST', message: 'Content-Type must be application/json.' }
    });
  }
  let action = null;
  let params = {};
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return webAppJsonResponse_({
        ok: false,
        error: { code: 'BAD_REQUEST', message: 'Request body must be a JSON object: {"action":...,"params":...}.' }
      });
    }
    if (typeof body.action !== 'string') {
      return webAppJsonResponse_({
        ok: false,
        error: { code: 'BAD_REQUEST', message: 'Request body must include a string action.' }
      });
    }
    action = body.action;
    params = body.params;
    if (params === null || typeof params !== 'object') params = {};
  } catch (error) {
    return webAppJsonResponse_({ ok: false, error: { code: 'BAD_REQUEST', message: 'Request body must be JSON: {"action":...,"params":...}.' } });
  }
  return webAppJsonResponse_(dispatchWebAppAction_(action, params, 'POST'));
}

function checkpointTaskCreateBatch_(state) {
  if (!SYNC_TASK_CREATE_BATCH_AWAITING_FINAL_COMMIT_) return false;
  normalizeState_(state);
  persistSyncState_(state, { finalCommit: true });
  taskCreateProgressClear_();
  SYNC_TASK_CREATE_BATCH_AWAITING_FINAL_COMMIT_ = false;
  SYNC_TASK_CREATE_BATCH_PENDING_STATE_ = null;
  return true;
}

function syncAll() {
  const entryStartedAt = initializeExecutionBudget_();
  beginSyncObservability_(entryStartedAt);
  // arm an execution-local gate object for the whole round.  It
  // stays inert until state + safety are both available inside the lock (see
  // below); the finally at the end of this function ALWAYS clears it, so a
  // later non-sync call in the same process can never inherit a confirmed gate.
  const ciRound = { enabled: false, confirmed: false, state: null, safety: null };
  setCategoryImportanceRound_(ciRound);
  try {
  const round = withGlobalLock_(function() {
    const startedAt = entryStartedAt;
    const roundId = deletionRoundId_(startedAt);
    let state;
    let snap = null;
    let safetyAtStart = null;
    let pendingTaskDeletionsBeforeRound = null;
    let pendingListDeletionsBeforeRound = null;
    let deletionStateBeforeApply = null;
    let roundFenceOpened = false;
    let finalStateCommitted = false;
    const deletionProgress = { durableJournalTaskIds: {}, invalidatedCandidateTaskIds: {}, discardCandidateTaskIds: {} };
    const listDeletionProgress = { durableListJournalKeys: {}, invalidatedListCandidateKeys: {} };
    try {
      state = loadStateForSync_();
      // A fence left by a crashed or double-save-failed run makes all volatile
      // proof untrusted. Persist the stripped baseline before clearing it; any
      // failure here stops before a single inventory or remote call.
      state = sanitizePreexistingSyncRoundFence_(state);
    } catch (e) {
      console.error('[Sync] State load failed: ' + e.message);
      sendFatalAlert_('State load failed: ' + e.message);
      logSyncSummary_('failure');
      throw e;
    }
    try {
      ensureTaskDeletionState_(state);
      ensureListDeletionState_(state);
      pendingTaskDeletionsBeforeRound = JSON.parse(JSON.stringify(state.pendingTaskDeletions));
      pendingListDeletionsBeforeRound = JSON.parse(JSON.stringify(state.pendingListDeletions));
      deletionProgress.pendingBeforeRound = pendingTaskDeletionsBeforeRound;
      listDeletionProgress.pendingListBeforeRound = pendingListDeletionsBeforeRound;
      // Write a fenced, baseline-only projection before any inventory/API
      // work. A hard crash can therefore retain completed-round 1/2 proof
      // without retaining current-round observations.
      openSyncRoundFence_(roundId);
      roundFenceOpened = true;
      beginSyncRoundProofProjection_(state, roundId,
        pendingTaskDeletionsBeforeRound, pendingListDeletionsBeforeRound);
      safetyAtStart = getSafetyConfig_();
      // only now are state + safety both proven available.  A
      // missing/invalid confirmation, or opt-in OFF, leaves the gate inert, so
      // the first round after enabling can never write importance/categories.
      // The durable confirmation record is the only opt-in: without it the
      // first round after any change can never write importance/categories.
      ciRound.enabled = true;
      ciRound.confirmed = categoryImportanceWritesConfirmed_();
      ciRound.state = state;
      ciRound.safety = safetyAtStart;
      if (!safetyAtStart.allowDeletions) {
        // Pause durable delete intent before any inventory/API work.  If the
        // snapshot subsequently fails, catch-save still preserves this pause.
        pauseTaskDeletions_(state);
        pausePreparedDeletionJournals_(state);
        // Do not rely solely on the later success/catch save: a process crash
        // between inventory calls must not leave a prepared intent armed.
        persistSyncState_(state);
      }
      // This is independent from SYNC_ALLOW_DELETIONS.  It may write only the
      // pause of an existing list intent, and always occurs before inventories.
      pauseListDeletionIntentBeforeInventory_(state, safetyAtStart);
      cleanupTombstones_(state);
      cleanupListTombstones_(state);
      snap = buildSnapshot_(state, startedAt);
      // Retention sweep.  Runs here because it needs the completed
      // inventory on BOTH sides and must finish before rotationRebind_ and the
      // create batch: an evicted pair's ids must not be re-bound, and its
      // retiredPairs evidence must exist before candidates are computed.
      // State-only; it never mutates a provider and never deletes a remote task.
      if (typeof runCompletedRetentionSweep_ === 'function') {
        runCompletedRetentionSweep_(state, snap, roundId, startedAt, null);
      }
      // Rotation rebind MUST run before the create batch below: the candidate
      // scan only checks state.g2m[freshId] and never the [TTS-REC] marker, so
      // an un-rebound rotated id would be created as a duplicate Microsoft
      // task.  Running before reconcileMapped_ also means a rotation is never
      // observed as a user deletion.  The step is memory-only and fail-closed.
      rotationRebind_(state, snap);
      // Recurrence advancement sweep: advances the Google copy of a
      // Microsoft-native recurring series after a completion is observed.
      // Must run AFTER rotationRebind_ (re-keyed records are seen under their
      // new Google id) and BEFORE the create batch below so the per-round
      // create-hold set is armed before candidates are computed.
      if (typeof recurrenceAdvanceSweep_ === 'function') {
        recurrenceAdvanceSweep_(state, snap, {
          advanceEnabled: true,
          nowMs: Date.now(),
          syncTimeZone: syncTimeZone_(),
          roundId: roundId
        });
      }
      if (typeof discoverSubtaskRelationships_ === 'function') {
        discoverSubtaskRelationships_(state, snap, startedAt, roundId, Date.now());
        // SYNC_ALLOW_DELETIONS is the operator-wide delete switch and subtask
        // deletes are deletions too (2026-10-13 decision): pass it down so the
        // subtask module arms no journals and issues no remote deletes while
        // it is off.  Observation stays on — it is read-only evidence.
        reconcileSubtasks_(state, snap, {
          enableSubtasks: true, allowDeletions: safetyAtStart.allowDeletions, roundId: roundId
        });
      }
      while (true) {
        if (state.taskCreateBatch) {
          createUnmapped_(state, snap, startedAt);
          if (state.taskCreateBatch) throw new Error('TASK_CREATE_RECOVERY_PENDING: create batch is held; ordinary sync is fenced.');
        } else {
          // Cold-start bootstrap gate (2026-10-03 double-task incident):
          // adoption runs first; remaining one-sided creates are held
          // (fail-closed) until setupWizardConfirmBootstrap() releases them.
          // A fast incremental tick must never resolve the gate: an empty delta
          // would read as "both sides empty" and close bootstrap prematurely.
          const bootstrapGate = snap.cadenceMode === 'fast'
            ? { blocked: true } : bootstrapCreationGate_(state, snap);
          if (bootstrapGate.blocked) break;
          if (!remainingTimeOk_(startedAt, TASK_CREATE_BATCH_START_RESERVE_MS) || !taskCreateBatchCandidates_(state, snap).length) break;
          createUnmapped_(state, snap, startedAt);
          if (state.taskCreateBatch) throw new Error('TASK_CREATE_RECOVERY_PENDING: create batch held; ordinary sync is fenced.');
        }
        if (SYNC_TASK_CREATE_BATCH_AWAITING_FINAL_COMMIT_) checkpointTaskCreateBatch_(state);
      }
      // Rec-stamp backfill sweep (2026-11-17): pairs armed by the create lag
      // path carry rec.rst; the sweep stamps through updateGTask_ once Graph
      // materializes the recurrence field and is a no-op for every pair
      // without rec.rst.  Runs before the Time Bridge so a freshly stamped
      // pair converges within the same round.
      if (typeof backfillRecStampSweep_ === 'function') {
        backfillRecStampSweep_(state, snap, startedAt);
      }
      if (typeof timeBridgeRun_ === 'function') {
        timeBridgeRun_(state, snap, startedAt, roundId);
      }
      reconcileMapped_(state, snap, startedAt, roundId, deletionProgress);
      // Quarantine release sweep: re-evaluate collisionQuarantined pairs
      // every round, independent of the intake knob. A pair whose collision is
      // gone (event deleted / cancelled / reverted to the exact rendered echo)
      // resumes rendering THIS round; still-colliding pairs stay quarantined.
      // Fail-closed: sweep errors only count, never abort the round.
      if (typeof calendarIntakeReleaseQuarantines_ === 'function') {
        var releaseSweep = calendarIntakeReleaseQuarantines_(
          state, snap, state.calendarProjection && state.calendarProjection.calendarId);
        if (releaseSweep && releaseSweep.checked) {
          console.log('[CalendarIntake] Release sweep: checked=' + releaseSweep.checked +
            ' released=' + releaseSweep.released + ' stayed=' + releaseSweep.stayed +
            ' errors=' + releaseSweep.errors);
        }
      }
      // The Calendar renderer runs after the merge: the merge decides the due
      // date, and the projection reads the converged rec.td (§3.8).
      if (typeof timeBridgeRunRenderersAfterMerge_ === 'function') {
        timeBridgeRunRenderersAfterMerge_(state, snap, startedAt, roundId);
      }
      // Calendar intake runs after the merge and the Calendar renderers:
      // the intake observes this round's fully rendered Calendar state, so a
      // same-round re-render cannot immediately undo an adoption or overwrite
      // an isolated event.  An adopted due date is written through the engine's
      // own Google task-update path so the next merge treats it as a genuine
      // Google-side edit.  The SYNC_CALENDAR_INTAKE knob defaults to ON; users who
      // prefer one-way projection only can set it to 'false'.
      if (typeof calendarIntakeRun_ === 'function') {
        calendarIntakeRun_(state, snap, startedAt);
      }
      deletionStateBeforeApply = captureTaskDeletionState_(state);
      applyConfirmedTaskDeletions_(state, snap, roundId, deletionProgress);
      applyConfirmedListDeletions_(state, snap, roundId, listDeletionProgress, deletionProgress);
      state.health.lastSuccessfulSyncAt = new Date().toISOString();
      state.health.lastFailedSyncAt = null;
      state.health.lastErrorMessage = null;
      state.health.consecutiveFailures = 0;
      state.health.lastSuccessfulRoundId = roundId;
      state.health.roundFenceProjectionId = null;
      // Dual-cadence.  The watermarks are committed here, not in
      // buildSnapshot_, so an aborted round leaves the previous watermarks in
      // place and the next fast tick re-reads what this round never applied.
      if (typeof commitCadenceWatermarks_ === 'function') {
        commitCadenceWatermarks_(state, snap);
        advanceCadenceRound_(state);
      }
      // v1.2.0 — prune converged rec.res.journals before the final commit, but
      // only after the persistent convergence counter (top-level state) has
      // observed enough consecutive converged rounds.  Defended with a typeof
      // guard like the other optional sync hooks in this file.
      if (typeof compactResourceJournals_ === 'function') {
        compactResourceJournals_(state);
      }
      normalizeState_(state);
      const finalGeneration = persistSyncState_(state, { finalCommit: true });
      if (SYNC_TASK_CREATE_BATCH_AWAITING_FINAL_COMMIT_) {
        taskCreateProgressClear_();
        SYNC_TASK_CREATE_BATCH_AWAITING_FINAL_COMMIT_ = false;
        SYNC_TASK_CREATE_BATCH_PENDING_STATE_ = null;
      }
      finalStateCommitted = true;
      recordSuccessfulSyncRound_(roundId, finalGeneration);
      clearSyncRoundFence_();
      console.log('[Sync] Completed. mapping=' + Object.keys(state.g2m).length);
      logSyncSummary_('success');
      // The round state IS the result; syncAll was fire-and-forget and fell
      // through here, so the web app surfaced a bare undefined that the
      // desktop rendered as `response: null` -- indistinguishable from a skip
      // and read as a failure (measured 2026-10-07 14:08: a manual Sync All
      // completed in 31s and still showed null). Name the success. Content
      // stays summary-level: identifiers and counts, never task data.
      return {
        completed: true,
        roundId: roundId,
        mappingCount: Object.keys(state.g2m).length,
        completedAt: new Date().toISOString()
      };
    } catch (e) {
      const isTimeBudget = String(e.message).indexOf('TIME_BUDGET_') === 0;
      if (!finalStateCommitted && SYNC_TASK_CREATE_BATCH_AWAITING_FINAL_COMMIT_ && SYNC_TASK_CREATE_BATCH_PENDING_STATE_) {
        state.taskCreateBatch = SYNC_TASK_CREATE_BATCH_PENDING_STATE_;
      }
      try {
        // A final state commit followed by a failed fence clear is a special
        // crash-recovery state. Do not overwrite it or clear the fence here:
        // next load must verify the durable final commit before resuming.
        if (roundFenceOpened && finalStateCommitted) throw e;
        // Only a successful pre-delete journal save may survive a failed round.
        // Restore every other candidate to its prior completed-round value so an
        // unrelated journal retry cannot promote it from 1/2 to 2/2.
        if (pendingTaskDeletionsBeforeRound) {
          rollbackUndurableTaskDeletionChanges_(
            state,
            deletionStateBeforeApply,
            pendingTaskDeletionsBeforeRound,
            deletionProgress.durableJournalTaskIds,
            deletionProgress.invalidatedCandidateTaskIds,
            deletionProgress.discardCandidateTaskIds,
            !((snap && snap.safety && !snap.safety.allowDeletions) ||
              (safetyAtStart && !safetyAtStart.allowDeletions))
          );
        }
        if (pendingListDeletionsBeforeRound) {
          rollbackUndurableListDeletionChanges_(
            state,
            pendingListDeletionsBeforeRound,
            listDeletionProgress,
            !!(safetyAtStart && safetyAtStart.allowListDeletions)
          );
        }
        if (!isTimeBudget) {
          state.health.lastFailedSyncAt = new Date().toISOString();
          state.health.lastErrorMessage = redactHealthErrorMessage_(e.message || e);
          state.health.consecutiveFailures = (state.health.consecutiveFailures || 0) + 1;
        }
        normalizeState_(state);
        persistSyncState_(state);
        // A catch-save is a committed stripped baseline, so it may end this
        // round. If this clear fails, leave the fence for next-run sanitizing.
        if (roundFenceOpened) clearSyncRoundFence_();
      } catch (saveError) {
        console.error('[Sync] Progress save failed: ' + saveError.message);
      }
      if (isTimeBudget) {
        console.warn('[Sync] Near the time limit; durable state was saved safely. The next round will rerun the full inventory, with no persisted page cursor.');
        // A budget-exhausted round commits no final state, so
        // lastSuccessfulSyncAt stops advancing while syncAll keeps looking
        // healthy from the outside.  Once no round has completed for a few
        // trigger intervals, say so by email (cooldowned; §3.6).
        maybeSendSyncStaleAlert_(state);
        logSyncSummary_('time_budget');
        return {
          partial: true,
          reason: 'TIME_BUDGET',
          message: 'The round hit an error near the execution time limit. Durable state was saved safely and the next round reruns the full inventory; nothing was lost.'
        };
      }
      sendFatalAlert_(String(e.message || e));
      console.error('[Sync] Failed: ' + e.message + '\n' + (e.stack || ''));
      logSyncSummary_('failure');
      throw e;
    }
  });
  if (round === null) {
    // withGlobalLock_ returns null only when tryLock timed out: another round
    // (normally the 10-minute trigger) holds the script lock. Skipping is the
    // correct, safe outcome -- but a bare null surfaced on the desktop as
    // `response: null` with no explanation and read as a failure (measured
    // 2026-10-07 13:43: a manual Sync All lost the lock to the 13:42 trigger
    // round). Name the skip so callers can show it.
    return {
      skipped: true,
      reason: 'LOCK_HELD',
      message: 'Another sync round is already running (usually the 10-minute trigger). This round was skipped; the running round\'s result applies.'
    };
  }
  if (round === undefined) {
    // Safety net: every path in this function now returns a named object.
    // Reaching here means a return path was missed -- name it instead of
    // shipping a bare undefined that the desktop renders as `response: null`.
    return {
      completed: false,
      reason: 'UNNAMED_OUTCOME',
      message: 'The round finished without a named outcome (engine bug). The sync state itself is authoritative; check the status lights.'
    };
  }
  return round;
  } finally {
    // never leak the confirmed round gate past this sync call.
    setCategoryImportanceRound_(null);
  }
}

// Only structured pendingMoves use stable opaque labels rather than provider
// IDs. They are diagnostic pseudonyms, not a security boundary. Legacy
// actions/warnings deliberately retain their existing operator-facing output,
// so callers must not treat the whole dry-run report as shareable.

function dryRunReport() {
  initializeExecutionBudget_();
  return withGlobalLock_(function() {
    let safety;
    try {
      safety = getSafetyConfig_();
    } catch (e) {
      const report = {
        warnings: [boundedSafetyConfigIssue_(e)],
        actions: [],
        info: [],
        pendingMoves: [],
        pendingMoveSummary: pendingMoveSummary_([]),
        note: 'Configuration validation stopped this read-only report before provider inventory.'
      };
      console.log(JSON.stringify(report, null, 2));
      return report;
    }
    const roundFence = syncRoundFenceStatus_();
    const loaded = loadStateForInspection_();
    if (loaded.corrupt) {
      const pendingMoves = [];
      const report = {
        warnings: ['STATE_CORRUPT: State exists but cannot be read. Do not run syncAll. Run exportRawSyncState() and pause syncing.'].concat(
          roundFence.active ? ['ROUND_FENCE_ACTIVE: The next syncAll will safely clear volatile proof first.'] : []
        ),
        roundFence: roundFence,
        pendingMoves: pendingMoves,
        pendingMoveSummary: pendingMoveSummary_(pendingMoves),
        note: 'Read-only report; no lists or tasks are created, updated, or deleted.'
      };
      console.log(JSON.stringify(report, null, 2));
      return report;
    }
    const state = loaded.state;
    const warnings = [];
    const actions = [];
    const info = [];
    const pendingMoves = [];
    if (roundFence.active) {
    warnings.push('[WARNING] An unfinished sync-round safety fence exists; the next syncAll will verify final commit or preserve baseline proof before continuing.');
    }
    const allGLists = providerGetLists_('google');
    const gLists = allowedGoogleLists_(allGLists, safety);
    const selectedGListIds = {};
    gLists.forEach(function(list) { selectedGListIds[list.id] = true; });
    const msLists = providerGetLists_('microsoft');
    if (isAutoDiscoveryMode_(safety)) {
      const excludedMicrosoft = msLists.filter(function(list) {
        return !isAutoEligibleMicrosoftList_(list, safety);
      }).map(function(list) {
        return {
          id: list.id,
          title: list.displayName || '(Untitled list)',
          reason: normalizeListName_(list.wellknownListName) === 'flaggedemails'
            ? 'FLAGGED_EMAILS'
            : list.isOwner !== true || list.isShared !== false
              ? 'NOT_OWNED_OR_SHARED'
              : 'EXCLUDED_OR_UNKNOWN_LIST_TYPE'
        };
      });
      let gDefaultList;
      let plan;
      let lifecycle;
      let autoError = null;
      try {
        gDefaultList = providerGetDefaultList_('google');
        if (!gDefaultList || !gDefaultList.id || !allGLists.some(function(list) {
          return list.id === gDefaultList.id;
        })) {
          throw new Error('AUTO_DEFAULT_LIST_LOOKUP_FAILED: Google default list is not in this round\'s inventory.');
        }
        lifecycle = classifyListLifecycle_(state, allGLists, msLists, gDefaultList, safety);
        plan = planAutoListMappings_(state, gLists, msLists, gDefaultList, safety, lifecycle);
      } catch (e) {
        autoError = String(e.message || e);
      }
    const googleTaskCounts = {};
    const microsoftTaskCounts = {};
    const moveInventory = {
      gTasksById: {},
      msTasksById: {},
      gListByTask: {},
      msListByTask: {}
    };
      let googleTasks = 0;
      let microsoftTasks = 0;
      if (!autoError) {
        gLists.forEach(function(list) {
          try {
          const tasks = providerGetTasks_('google', list.id);
          googleTaskCounts[list.id] = tasks.length;
          googleTasks += tasks.length;
          tasks.forEach(function(task) {
            moveInventory.gTasksById[task.id] = task;
            moveInventory.gListByTask[task.id] = list.id;
          });
          } catch (e) {
            if (isNotFoundError_(e)) {
              warnings.push('[WARNING] Google list ' + (list.title || list.id) + ' is unreadable and may be missing.');
              return;
            }
            throw e;
          }
        });
        plan.eligibleMicrosoftLists.forEach(function(list) {
          try {
          const tasks = providerGetTasks_('microsoft', list.id);
          microsoftTaskCounts[list.id] = tasks.length;
          microsoftTasks += tasks.length;
          tasks.forEach(function(task) {
            moveInventory.msTasksById[task.id] = task;
            moveInventory.msListByTask[task.id] = list.id;
          });
          } catch (e) {
            if (isNotFoundError_(e)) {
              warnings.push('[WARNING] Microsoft list ' + (list.displayName || list.id) + ' is unreadable and may be missing.');
              return;
            }
            throw e;
          }
        });
      }
      if (autoError) {
        warnings.push('[WARNING] Auto list discovery stopped safely: ' + autoError);
      } else {
        plan.pairs.forEach(function(pair) {
          if (pair.existing) return;
          actions.push('[ACTION] Auto-pair existing lists: ' + pair.googleListTitle + ' ↔ ' + pair.microsoftListTitle + ' (' + pair.reason + ')');
          if ((googleTaskCounts[pair.googleListId] || 0) > 0 &&
              (microsoftTaskCounts[pair.microsoftListId] || 0) > 0) {
            warnings.push('[WARNING] Initial union: Existing lists "' + pair.googleListTitle + '" and "' +
              pair.microsoftListTitle + '" both contain tasks; tasks with the same name may be retained as duplicates.');
          }
        });
        plan.createMicrosoft.forEach(function(list) {
          actions.push('[ACTION] Google → Microsoft create list: ' + (list.title || '(Untitled list)'));
        });
      plan.createGoogle.forEach(function(list) {
        actions.push('[ACTION] Microsoft → Google create list: ' + (list.displayName || '(Untitled list)'));
      });
      plan.faults.forEach(function(fault) {
          warnings.push('[WARNING] Will isolate without guessing a pair: ' + fault.reason + ' (' +
            (fault.googleListTitle || fault.microsoftListTitle || 'Unknown list') + ')');
        });
      }
      // A discovery failure leaves normal move candidates unobservable, but a
      // durable journal is still reported as RECOVERY with snapshot=MISSING.
      appendTaskMovePreview_(state, moveInventory, safety, actions, warnings, pendingMoves);
      if (!safety.allowDeletions) {
        info.push('[INFO] SYNC_ALLOW_DELETIONS=false; task-deletion candidates will not be accumulated or advanced.');
      }
      if (!safety.allowTaskMoves) {
        info.push('[INFO] SYNC_ALLOW_TASK_MOVES=false; Google cross-list moves will be blocked.');
      }
      if (!safety.allowListDeletions) {
        info.push('[INFO] SYNC_ALLOW_LIST_DELETIONS=false; list-deletion candidates will not be accumulated or advanced.');
      }
      const report = {
        warnings: warnings,
        actions: actions,
        info: info,
        pendingMoves: pendingMoves,
        pendingMoveSummary: finalizePendingMovePreview_(pendingMoves),
        listDiscoveryMode: 'auto',
        autoDiscoveryError: autoError,
        googleDefaultListId: gDefaultList ? gDefaultList.id : null,
        autoPlan: plan ? {
          pairs: plan.pairs,
          createMicrosoft: plan.createMicrosoft.map(function(list) {
            return { id: list.id, title: list.title || '(Untitled list)' };
          }),
          createGoogle: plan.createGoogle.map(function(list) {
            return { id: list.id, title: list.displayName || '(Untitled list)' };
          }),
          faults: plan.faults.map(function(fault) {
            const copy = Object.assign({}, fault);
            delete copy.key;
            return copy;
          })
        } : null,
        excludedMicrosoftLists: excludedMicrosoft,
        googleListsSelected: gLists.length,
        googleListsTotal: allGLists.length,
        microsoftListsTotal: msLists.length,
        microsoftListsEligible: plan ? plan.eligibleMicrosoftLists.length : null,
        googleTasks: googleTasks,
        microsoftTasksInEligibleLists: microsoftTasks,
        deletionsEnabled: safety.allowDeletions,
        taskMovesEnabled: safety.allowTaskMoves,
        roundFence: roundFence,
        taskDeletion: taskDeletionObservability_(state, safety),
        listDeletion: listDeletionObservability_(state, safety),
        reservedMissingPairs: lifecycle ? lifecycle.pairs.filter(function(pair) {
          return pair.status !== 'both_live' || pair.tracked || pair.tombstoned;
        }).length : null,
        lifecycleStatuses: lifecycle ? lifecycle.pairs.reduce(function(counts, pair) {
          counts[pair.status] = (counts[pair.status] || 0) + 1;
          return counts;
        }, {}) : null,
        note: 'Read-only auto list-discovery preview; no lists or tasks are created, updated, or deleted.'
      };
      console.log(JSON.stringify(report, null, 2));
      return report;
    }
    const explicitPairRaw = configuredListPairsRaw_();
    let explicitPairConfig = { configured: false, pairs: [] };
    let explicitPairDetails = [];
    let explicitPairError = null;
    if (explicitPairRaw) {
      try {
        explicitPairConfig = parseConfiguredListPairs_(explicitPairRaw, safety, true);
        explicitPairDetails = validateConfiguredListPairInventory_(
          explicitPairConfig.pairs,
          allGLists,
          msLists
        );
        const pairStatuses = validateConfiguredListPairState_(explicitPairConfig.pairs, state);
        const statusByGoogle = {};
        pairStatuses.forEach(function(item) { statusByGoogle[item.googleListId] = item.status; });
        explicitPairDetails.forEach(function(item) {
          item.status = statusByGoogle[item.googleListId];
        });
        const pendingCount = pairStatuses.filter(function(item) {
          return item.status === 'READY_TO_APPLY';
        }).length;
        if (pendingCount) {
          actions.push('[ACTION] Explicit list pairs are validated but not applied; run applyConfiguredListPairs() first.');
        } else {
          info.push('[INFO] All explicit ID pairs in SYNC_LIST_PAIRS_JSON have been applied.');
        }
      } catch (e) {
        explicitPairError = String(e.message || e);
        warnings.push('[WARNING] Explicit list pairs are invalid or not ready: ' + explicitPairError);
      }
    }
    if (!safety.googleListIds.length) {
      warnings.push('[WARNING] SYNC_GOOGLE_LIST_IDS is not configured; syncAll and createTrigger will refuse to run.');
    }
    warnings.push('[WARNING] dryRunReport is a read-only inventory and configuration report; it does not preview task-level updates, deletions, or conflicts.');
    if (!safety.allowDeletions) {
      info.push('[INFO] SYNC_ALLOW_DELETIONS=false; task-deletion candidates will not be accumulated or advanced.');
    }
    if (!safety.allowTaskMoves) {
      info.push('[INFO] SYNC_ALLOW_TASK_MOVES=false; Google cross-list moves will be blocked.');
    }
    if (!safety.allowListDeletions) {
      info.push('[INFO] SYNC_ALLOW_LIST_DELETIONS=false; list-deletion candidates will not be accumulated or advanced.');
    }
    if (listDeletionModeError_(safety)) {
      warnings.push('[WARNING] SYNC_ALLOW_LIST_DELETIONS=true is allowed only in auto mode; syncAll will durably pause existing list journals before refusing to run.');
    }
    const faults = [];
    Object.keys(state.listFaults.ms).forEach(function(msId) {
      const f = state.listFaults.ms[msId];
      faults.push(Object.assign({ side: 'microsoft', msListId: msId }, f));
      warnings.push('[WARNING] List isolated: Microsoft ' + msId + ' (Google: ' + (f.gListTitle || f.gListId || 'Unknown') + '). syncAll will skip it.');
    });
    Object.keys(state.listFaults.g).forEach(function(gId) {
      const f = state.listFaults.g[gId];
      faults.push(Object.assign({ side: 'google', gListId: gId }, f));
      warnings.push('[WARNING] List isolated: Google ' + (f.gListTitle || gId) + '. syncAll will skip it.');
    });
    const explicitPairByGoogle = {};
    explicitPairConfig.pairs.forEach(function(pair) {
      explicitPairByGoogle[pair.googleListId] = pair.microsoftListId;
    });
    const googleListsWithoutMapping = gLists.filter(function(list) {
      return !state.listMap[list.id] && !isGListFaulted_(state, list.id);
    }).map(function(list) {
      let nextSyncAction = 'CREATE_MICROSOFT_LIST';
      if (explicitPairRaw) {
        nextSyncAction = !explicitPairError && explicitPairByGoogle[list.id]
          ? 'APPLY_EXPLICIT_PAIR_FIRST'
          : 'BLOCKED_BY_EXPLICIT_PAIR_CONFIG';
      }
      return {
        id: list.id,
        title: list.title || '(Untitled list)',
        microsoftListId: explicitPairByGoogle[list.id] || null,
        nextSyncAction: nextSyncAction
      };
    });
    googleListsWithoutMapping.forEach(function(item) {
      if (item.nextSyncAction === 'CREATE_MICROSOFT_LIST') {
        actions.push('[ACTION] The next syncAll will create a Microsoft list: ' + item.title);
      } else if (item.nextSyncAction === 'APPLY_EXPLICIT_PAIR_FIRST') {
        actions.push('[ACTION] Google list "' + item.title + '" must first apply an explicit Microsoft list ID pair.');
      } else {
        actions.push('[ACTION] Google list "' + item.title + '" is safely blocked by an invalid explicit-pair configuration.');
      }
    });
    const possibleNameCollisions = [];
    if (!ALLOW_NAME_PAIRING && !explicitPairRaw) {
      gLists.forEach(function(gList) {
        const same = msLists.filter(function(ms) { return ms.displayName === gList.title; });
        if (same.length && !state.listMap[gList.id]) {
          possibleNameCollisions.push({
            googleListTitle: gList.title || '(Untitled list)',
            microsoftListTitles: same.map(function(x) { return x.displayName; }),
            note: 'ALLOW_NAME_PAIRING=false, so no automatic pairing will occur; the next syncAll will create a new Microsoft list.'
          });
        }
      });
      possibleNameCollisions.forEach(function(item) {
        info.push('[INFO] Google list "' + item.googleListTitle + '" has a Microsoft list with the same name, but they will not be paired automatically.');
      });
    }
  let gTaskCount = 0;
  let msTaskCount = 0;
  const explicitMoveInventory = {
    gTasksById: {},
    msTasksById: {},
    gListByTask: {},
    msListByTask: {}
  };
  gLists.forEach(function(list) {
      if (isGListFaulted_(state, list.id)) return;
      try {
      const tasks = providerGetTasks_('google', list.id);
      gTaskCount += tasks.length;
      tasks.forEach(function(task) {
        explicitMoveInventory.gTasksById[task.id] = task;
        explicitMoveInventory.gListByTask[task.id] = list.id;
      });
      } catch (e) {
        if (isNotFoundError_(e)) {
          warnings.push('[WARNING] Google list ' + (list.title || list.id) + ' is unreadable and may be missing.');
          return;
        }
        throw e;
      }
    });
    const candidateMsIds = Object.keys(state.listMap).map(function(gId) {
      if (!selectedGListIds[gId]) return null;
      if (isGListFaulted_(state, gId)) return null;
      const msId = state.listMap[gId];
      if (!msId || isMsListFaulted_(state, msId)) return null;
      return msId;
    }).filter(Boolean);
    if (!explicitPairError) {
      explicitPairConfig.pairs.forEach(function(pair) {
        if (selectedGListIds[pair.googleListId]) candidateMsIds.push(pair.microsoftListId);
      });
    }
    const mappedMsIds = Array.from(new Set(candidateMsIds));
  mappedMsIds.forEach(function(msListId) {
    try {
      const tasks = providerGetTasks_('microsoft', msListId);
      msTaskCount += tasks.length;
      tasks.forEach(function(task) {
        explicitMoveInventory.msTasksById[task.id] = task;
        explicitMoveInventory.msListByTask[task.id] = msListId;
      });
      } catch (e) {
        if (isNotFoundError_(e)) {
          warnings.push('[WARNING] Microsoft list ' + msListId + ' is unreadable and may be missing.');
          return;
        }
        throw e;
    }
  });
  appendTaskMovePreview_(state, explicitMoveInventory, safety, actions, warnings, pendingMoves);
  const report = {
      warnings: warnings,
      actions: actions,
      info: info,
      pendingMoves: pendingMoves,
      pendingMoveSummary: finalizePendingMovePreview_(pendingMoves),
      faults: faults,
      googleListsWithoutMapping: googleListsWithoutMapping,
      possibleNameCollisions: possibleNameCollisions,
      explicitListPairsConfigured: !!explicitPairRaw,
      explicitListPairs: explicitPairDetails,
      explicitListPairError: explicitPairError,
      googleListsSelected: gLists.length,
      googleListsTotal: allGLists.length,
      configuredGoogleListIds: safety.googleListIds,
      deletionsEnabled: safety.allowDeletions,
      taskMovesEnabled: safety.allowTaskMoves,
      roundFence: roundFence,
      taskDeletion: taskDeletionObservability_(state, safety),
      listDeletion: listDeletionObservability_(state, safety),
      microsoftLists: msLists.length,
      googleTasks: gTaskCount,
      microsoftTasksInMappedLists: msTaskCount,
      mappedPairs: Object.keys(state.g2m).length,
      note: 'Read-only inventory and configuration report; no lists or tasks are created, updated, or deleted.'
    };
  console.log(JSON.stringify(report, null, 2));
  return report;
  });
}

function createTrigger() {
  initializeExecutionBudget_();
  const safety = getSafetyConfig_();
  requireSyncAllowlist_(safety);
  requireConfiguredListPairsApplied_(loadStateForSync_(), safety);
  ScriptApp.getProjectTriggers().forEach(function(trigger) {
    if (trigger.getHandlerFunction() === 'syncAll') ScriptApp.deleteTrigger(trigger);
  });
  ScriptApp.newTrigger('syncAll').timeBased().everyMinutes(SYNC_TRIGGER_INTERVAL_MINUTES).create();
  console.log('[Trigger] Created a sync every ' + SYNC_TRIGGER_INTERVAL_MINUTES +
    ' minutes; each run has a 5.25-minute budget, and overlaps are safely skipped by the global lock.');
}

function deleteSyncTriggers() {
  initializeExecutionBudget_();
  ScriptApp.getProjectTriggers().forEach(function(trigger) {
    if (trigger.getHandlerFunction() === 'syncAll') ScriptApp.deleteTrigger(trigger);
  });
}

function inspectSyncState() {
  const roundFence = syncRoundFenceStatus_();
  const loaded = loadStateForInspection_();
  if (loaded.corrupt) {
    console.log(JSON.stringify({
      error: 'STATE_CORRUPT',
      roundFence: roundFence,
      note: 'State exists but cannot be read. Run exportRawSyncState() and pause syncing.'
    }, null, 2));
    return;
  }
  const state = loaded.state;
  const safety = getSafetyConfig_();
  console.log(JSON.stringify({
    updatedAt: state.updatedAt,
    health: state.health,
    lists: Object.keys(state.listMap).length,
    mappings: Object.keys(state.g2m).length,
    googleTombstones: Object.keys(state.tombstones.g).length,
    microsoftTombstones: Object.keys(state.tombstones.m).length,
    taskDeletion: taskDeletionObservability_(state, safety),
    taskMoves: taskMoveObservability_(state),
    listDeletion: listDeletionObservability_(state, safety),
    // WO-11: field-merge conflict isolation was previously invisible to
    // operators (ordinaryObservability_ had zero callers).  The count is
    // bounded reason-free data (a number), safe for the inspect report.
    fieldConflicts: ordinaryObservability_(state).fieldConflicts,
    googleListFaults: Object.keys(state.listFaults.g).length,
    microsoftListFaults: Object.keys(state.listFaults.ms).length,
    roundFence: roundFence
  }, null, 2));
}

// Move-journal operations are deliberately two-stage.  The Script Property is
// an auditable operator request, preview creates a token from fresh live
// evidence, and apply obtains that evidence again before changing only local
function inspectSubtaskOperations() {
  return withGlobalLock_(function() {
    assertNoActiveSyncRoundFence_('SUBTASK_OPERATION');
    const state = loadStateForSync_();
    const operations = subtaskInspectEntries_(state).map(subtaskInspectPublic_);
    const report = {
      operationCount: operations.length,
      operations: operations,
      subtasks: subtaskObservability_(state),
      note: 'Read-only bounded report. No titles, notes, tokens, or raw provider IDs. Set SYNC_SUBTASK_OPERATION_JSON and call previewSubtaskOperation() before ABANDON or RESOLVE. There is no retry-create action.'
    };
    console.log(JSON.stringify(report, null, 2));
    return report;
  });
}

function previewSubtaskOperation() {
  initializeExecutionBudget_();
  return withGlobalLock_(function() {
    assertNoActiveSyncRoundFence_('SUBTASK_OPERATION');
    const operation = parseSubtaskOperation_(false);
    const state = loadStateForSync_();
    const entry = subtaskResolveInspectEntry_(state, operation.operationRef);
    const plan = subtaskOperationPlan_(operation, entry);
    const previewToken = subtaskOperationDigest_(operation, entry);
    const report = {
      action: operation.action,
      operation: subtaskInspectPublic_(entry),
      ok: plan.ok,
      code: plan.ok ? 'READY' : plan.code,
      previewToken: previewToken,
      note: 'Apply rereads local journal state under the global lock; it never POSTs, PATCHes, or DELETEs a provider object.'
    };
    console.log(JSON.stringify(report, null, 2));
    return report;
  });
}

function applySubtaskOperation() {
  initializeExecutionBudget_();
  return withGlobalLock_(function() {
    assertNoActiveSyncRoundFence_('SUBTASK_OPERATION');
    const operation = parseSubtaskOperation_(true);
    const state = loadStateForSync_();
    const entry = subtaskResolveInspectEntry_(state, operation.operationRef);
    if (entry.revision !== operation.revision) {
      throw new Error('SUBTASK_OPERATION_STALE_REVISION: Journal changed; inspect it again.');
    }
    const liveToken = subtaskOperationDigest_(operation, entry);
    if (operation.previewToken !== liveToken) {
      throw new Error('SUBTASK_OPERATION_STALE_PREVIEW: Journal changed; preview again.');
    }
    const plan = subtaskOperationPlan_(operation, entry);
    if (!plan.ok) throw new Error('SUBTASK_OPERATION_NOT_SAFE: ' + plan.code);
    subtaskApplyLocalOperation_(state, operation, entry, { persist: saveState_ });
    const report = {
      action: operation.action,
      operation: subtaskInspectPublic_(entry),
      ok: true,
      applied: true,
      note: 'Only local subtask journal/conflict/tombstone state was updated; no provider mutation occurred.'
    };
    console.log(JSON.stringify(report, null, 2));
    return report;
  });
}

function inspectTaskMoveJournals() {
  return withGlobalLock_(function() {
    assertNoActiveSyncRoundFence_('MOVE_OPERATION');
    const state = loadStateForSync_();
    const journals = taskMoveJournalEntries_(state).map(taskMoveJournalPublic_);
    const report = {
      journalCount: journals.length,
      journals: journals,
      taskMoves: taskMoveObservability_(state),
      note: 'This report shows only opaque refs and bounded evidence. First back up with exportRawSyncState(), then set SYNC_TASK_MOVE_OPERATION_JSON and call previewTaskMoveJournalOperation().'
    };
    console.log(JSON.stringify(report, null, 2));
    return report;
  });
}

function inspectTaskCreateBatch() {
  return withGlobalLock_(function() {
    assertNoActiveSyncRoundFence_('TASK_CREATE_OPERATION');
    const state = loadStateForSync_();
    const batch = state.taskCreateBatch;
    const progress = batch ? taskCreateProgressRead_(batch) : { batchId: null, boundary: null, entries: {} };
    const report = {
      active: !!batch,
      batchId: batch ? batch.batchId : null,
      direction: batch ? batch.direction : null,
      phase: batch ? batch.phase : null,
      itemCount: batch ? batch.items.length : 0,
      boundary: progress.boundary,
      entries: progress.entries,
      note: 'Read-only report. Set SYNC_TASK_CREATE_OPERATION_JSON and call previewTaskCreateBatchOperation() before any operator action.'
    };
    console.log(JSON.stringify(report, null, 2));
    return report;
  });
}

function previewTaskCreateBatchOperation() {
  initializeExecutionBudget_();
  return withGlobalLock_(function() {
    assertNoActiveSyncRoundFence_('TASK_CREATE_OPERATION');
    const operation = parseTaskCreateOperation_(false);
    const state = loadStateForSync_();
    const entry = taskCreateOperationEntry_(state, operation);
    const progress = taskCreateProgressRead_(entry.batch);
    const evidence = taskCreateOperationEvidence_(entry);
    const token = taskCreateOperationDigest_(operation, entry, evidence);
    const held = progress.boundary === entry.index && progress.entries[entry.index] &&
      ['HELD_ZERO', 'HELD_MULTI'].indexOf(progress.entries[entry.index].status) >= 0;
    const ok = operation.action === 'RESOLVE_EXISTING'
      ? evidence.candidateIds.length === 1 && evidence.candidateIds[0] === operation.destinationId &&
        progress.boundary === entry.index
      : held && evidence.candidateIds.length === 0;
    const report = { action: operation.action, batchId: entry.batch.batchId, index: entry.index,
      ok: ok, code: ok ? 'READY' : 'NOT_SAFE', candidateIds: evidence.candidateIds,
      inventoryComplete: evidence.inventoryComplete, previewToken: token,
      note: 'Apply rereads complete live evidence under the global lock; no provider mutation occurs in preview.' };
    console.log(JSON.stringify(report, null, 2));
    return report;
  });
}

function applyTaskCreateBatchOperation() {
  initializeExecutionBudget_();
  return withGlobalLock_(function() {
    assertNoActiveSyncRoundFence_('TASK_CREATE_OPERATION');
    const operation = parseTaskCreateOperation_(true);
    const state = loadStateForSync_();
    const entry = taskCreateOperationEntry_(state, operation);
    const progress = taskCreateProgressRead_(entry.batch);
    const evidence = taskCreateOperationEvidence_(entry);
    if (operation.previewToken !== taskCreateOperationDigest_(operation, entry, evidence)) {
      throw new Error('TASK_CREATE_OPERATION_STALE_PREVIEW: Live evidence changed; preview again.');
    }
    const held = progress.boundary === entry.index && progress.entries[entry.index] &&
      ['HELD_ZERO', 'HELD_MULTI'].indexOf(progress.entries[entry.index].status) >= 0;
    if (operation.action === 'RESOLVE_EXISTING') {
      if (evidence.candidateIds.length !== 1 || evidence.candidateIds[0] !== operation.destinationId ||
          progress.boundary !== entry.index) {
        throw new Error('TASK_CREATE_OPERATION_NOT_SAFE: exact destination marker verification failed.');
      }
      progress.entries[entry.index] = { status: 'ACKED', destinationId: operation.destinationId };
      if (progress.boundary === entry.index) delete progress.boundary;
    } else {
      if (!held || evidence.candidateIds.length !== 0) {
        throw new Error('TASK_CREATE_OPERATION_NOT_SAFE: release requires a held boundary and zero exact candidates.');
      }
      progress.entries[entry.index] = { status: 'REPOST_ALLOWED' };
      delete progress.boundary;
    }
    taskCreateProgressWrite_(progress);
    const report = { action: operation.action, batchId: entry.batch.batchId, index: entry.index,
      destinationId: operation.action === 'RESOLVE_EXISTING' ? operation.destinationId : null,
      ok: true, note: 'Operator sidecar action applied; the next syncAll performs the bounded recovery.' };
    console.log(JSON.stringify(report, null, 2));
    return report;
  });
}

function previewTaskCreateBatchRelease() {
  initializeExecutionBudget_();
  return withGlobalLock_(function() {
    assertNoActiveSyncRoundFence_('TASK_CREATE_RELEASE');
    const state = loadStateForSync_();
    const batch = state.taskCreateBatch;
    if (!batch) return { active: false, note: 'No active taskCreateBatch; nothing to release.' };
    const report = classifyTaskCreateBatchRelease_(state);
    report.active = true;
    report.note = 'Read-only preview. Call applyTaskCreateBatchRelease with confirmation ' +
      '"' + TASK_CREATE_RELEASE_CONFIRMATION + '" when verdict is SAFE. ' +
      'Apply re-verifies all evidence live before clearing the batch; it never deletes a task.';
    console.log('TASK_CREATE_RELEASE_PREVIEW ' + JSON.stringify(report));
    return report;
  });
}

function applyTaskCreateBatchRelease(params) {
  initializeExecutionBudget_();
  return withGlobalLock_(function() {
    assertNoActiveSyncRoundFence_('TASK_CREATE_RELEASE');
    const confirmation = params && params.confirmation;
    if (confirmation !== TASK_CREATE_RELEASE_CONFIRMATION) {
      throw new Error('TASK_CREATE_RELEASE_CONFIRMATION_REQUIRED: pass confirmation="' +
        TASK_CREATE_RELEASE_CONFIRMATION + '" (explicit duplicate-risk acknowledgement).');
    }
    const state = loadStateForSync_();
    const batch = state.taskCreateBatch;
    if (!batch) return { active: false, released: 0, note: 'No active taskCreateBatch.' };
    const report = classifyTaskCreateBatchRelease_(state);
    if (report.verdict !== 'SAFE') {
      throw new Error('TASK_CREATE_RELEASE_NOT_SAFE: ' + report.reasons.join(' | '));
    }
    // Strip create sentinels from surviving Google twins (microsoft_to_google
    // embeds a sentinel in the created G task's notes; the survivor will be
    // reposted as a fresh create and must not carry the marker text).
    if (batch.direction === 'microsoft_to_google') {
      report.items.forEach(function(entry) {
        if (entry.verdict !== 'SOURCE_LOST_DEST_ALIVE') return;
        let task = null;
        try {
          task = providerGetTask_('google', entry.destinationListId, entry.destinationId);
        } catch (e) {
          if (isNotFoundError_(e)) throw new Error('TASK_CREATE_RELEASE_EVIDENCE_CHANGED: destination ' +
            entry.destinationId + ' vanished between classification and apply.');
          throw e;
        }
        if (!task) throw new Error('TASK_CREATE_RELEASE_EVIDENCE_CHANGED: destination ' +
          entry.destinationId + ' vanished between classification and apply.');
        const notes = String(task.notes == null ? '' : task.notes);
        const item = batch.items[entry.index];
        const first = notes.indexOf(item.sentinel);
        if (first >= 0) {
          providerUpdateTask_('google', entry.destinationListId, entry.destinationId,
            { notes: notes.slice(0, first) + notes.slice(first + item.sentinel.length) });
          const verified = providerGetTask_('google', entry.destinationListId, entry.destinationId);
          if (!verified || String(verified.notes || '').indexOf(item.sentinel) >= 0) {
            throw new Error('TASK_CREATE_RELEASE_SENTINEL_STRIP_FAILED: destination ' +
              entry.destinationId + ' could not be verified clean; batch left untouched.');
          }
        }
      });
    }
    state.taskCreateBatch = null;
    taskCreateProgressClear_();
    normalizeState_(state);
    saveState_(state);
    report.released = batch.items.length;
    report.note = 'Batch cleared. Surviving tasks return to the ordinary unmapped-create flow ' +
      'and will be reposted with fresh dedup machinery on the next syncAll.';
    console.log('TASK_CREATE_RELEASE_APPLIED ' + JSON.stringify({ batchId: report.batchId,
      released: report.released }));
    return report;
  });
}

/* -------------------------------------------------------------------------
 * Two-stage dry-run for category / importance opt-in.
 *
 * Kept SEPARATE from dryRunReport(): that function is a read-only inventory
 * report that explicitly "does not preview task-level updates" (its own
 * warning), and operations.gs detectionScope.valuesIncludedInReport:false is
 * an existing privacy contract we must not widen.  These mirror
 * previewSubtaskOperation/applySubtaskOperation and
 * previewTaskCreateBatchRelease/applyTaskCreateBatchRelease: previewToken +
 * explicit confirmation constant + stale-preview rejection.
 *
 * The report is bounded and privacy-preserving: opaque task ids, marker kinds,
 * and the target importance/categories VALUES only.  No user title text, no
 * notes text, no raw provider IDs (construction brief §3 / §6).
 * ---------------------------------------------------------------------- */

function categoryImportanceInventory_(safety, state) {
  const gLists = allowedGoogleLists_(providerGetLists_('google'), safety);
  const items = [];
  gLists.forEach(function(list) {
    let tasks;
    try {
      tasks = providerGetTasks_('google', list.id);
    } catch (e) {
      if (isNotFoundError_(e)) return;  // bounded: an unreadable list is skipped
      throw e;
    }
    (tasks || []).forEach(function(task) {
      const rec = (state && state.g2m) ? state.g2m[task.id] : null;
      const high = categoryImportanceTitleHigh_(task && task.title);
      const tags = categoryImportanceTagsFromGoogle_(task, rec);
      const markers = [];
      if (high) markers.push('IMPORTANCE_HIGH');
      if (tags.ok && tags.categories && tags.categories.length) markers.push('CATEGORY_TAGS');
      if (!markers.length) return;  // no marker = Leave Alone, nothing to convert
      items.push({
        opaqueId: previewOpaqueId_('gTask', task.id),
        markers: markers,
        importance: high ? 'high' : null,
        // The masterCategories displayName is the tag string itself.  No
        // lookup table, no MailboxSettings.ReadWrite, no re-consent.
        categories: (tags.ok && tags.categories) ? tags.categories : null
      });
    });
  });
  items.sort(function(a, b) {
    if (a.opaqueId !== b.opaqueId) return a.opaqueId < b.opaqueId ? -1 : 1;
    return 0;
  });
  return items;
}

function categoryImportancePreviewToken_(items) {
  return previewOpaqueId_('categoryImportancePreview', JSON.stringify(items));
}

function previewCategoryImportance() {
  initializeExecutionBudget_();
  return withGlobalLock_(function() {
    assertNoActiveSyncRoundFence_('CATEGORY_IMPORTANCE');
    let safety;
    try {
      safety = getSafetyConfig_();
    } catch (e) {
      const report = {
        enabled: false, taskCount: 0, items: [], previewToken: null,
        warnings: [boundedSafetyConfigIssue_(e)],
        note: 'Configuration validation stopped this read-only preview before provider inventory.'
      };
      console.log(JSON.stringify(report, null, 2));
      return report;
    }
    const state = loadStateForSync_();
    const items = categoryImportanceInventory_(safety, state);
    const report = {
      enabled: categoryImportanceWritesConfirmed_(),
      taskCount: items.length,
      items: items,
      previewToken: categoryImportancePreviewToken_(items),
      confirmation: CATEGORY_IMPORTANCE_CONFIRMATION,
      note: 'Read-only bounded preview. No titles, notes, or raw provider IDs. ' +
        'Call applyCategoryImportanceConfirmation with confirmation="' +
        CATEGORY_IMPORTANCE_CONFIRMATION + '" and this previewToken to enable MS writes.'
    };
    console.log(JSON.stringify(report, null, 2));
    return report;
  });
}

function applyCategoryImportanceConfirmation(params) {
  initializeExecutionBudget_();
  return withGlobalLock_(function() {
    assertNoActiveSyncRoundFence_('CATEGORY_IMPORTANCE');
    const confirmation = params && params.confirmation;
    if (confirmation !== CATEGORY_IMPORTANCE_CONFIRMATION) {
      throw new Error('CATEGORY_IMPORTANCE_CONFIRMATION_REQUIRED: pass confirmation="' +
        CATEGORY_IMPORTANCE_CONFIRMATION + '" (explicit acknowledgement of MS metadata writes).');
    }
    // Reset is an intentional operator action: it only clears the durable
    // confirmation so every later syncAll reverts to zero MS writes.
    if (params && params.reset === true) {
      PropertiesService.getScriptProperties().deleteProperty(CATEGORY_IMPORTANCE_CONFIRMED_PROPERTY);
      const resetReport = {
        applied: false, reset: true,
        note: 'Confirmation cleared; MS importance/categories writes are disabled again. Re-run the preview to re-enable.'
      };
      console.log(JSON.stringify(resetReport, null, 2));
      return resetReport;
    }
    const safety = getSafetyConfig_();
    const state = loadStateForSync_();
    const items = categoryImportanceInventory_(safety, state);
    const liveToken = categoryImportancePreviewToken_(items);
    if (!params || params.previewToken !== liveToken) {
      throw new Error('CATEGORY_IMPORTANCE_STALE_PREVIEW: Inventory or markers changed; preview again.');
    }
    // Persist the acknowledgement in a Script Property: it survives rounds and
    // is reversible.  The sync gate re-reads it every round.
    PropertiesService.getScriptProperties().setProperty(
      CATEGORY_IMPORTANCE_CONFIRMED_PROPERTY,
      JSON.stringify({
        confirmed: true,
        confirmation: CATEGORY_IMPORTANCE_CONFIRMATION,
        previewToken: liveToken,
        confirmedAt: new Date().toISOString()
      }));
    const report = {
      applied: true, taskCount: items.length, previewToken: liveToken,
      note: 'Confirmed. The next syncAll may write importance/categories ONLY for marked Google tasks, and never clears an unmarked one.'
    };
    console.log(JSON.stringify(report, null, 2));
    return report;
  });
}

function previewTaskMoveJournalOperation() {
  initializeExecutionBudget_();
  return withGlobalLock_(function() {
    assertNoActiveSyncRoundFence_('MOVE_OPERATION');
    const operation = parseTaskMoveOperation_(false);
    const state = loadStateForSync_();
    const entry = resolveTaskMoveJournalRef_(state, operation.journalRef);
    if (entry.revision !== operation.revision) {
      throw new Error('MOVE_OPERATION_STALE_REVISION: Journal changed; inspect it again.');
    }
    const evidence = taskMoveOperationLiveEvidence_(state, entry);
    const plan = taskMoveOperationPlan_(operation, entry, evidence);
    const previewToken = taskMoveOperationEvidenceDigest_(operation, entry, evidence);
    const report = taskMoveOperationPublicResult_(operation, entry, evidence, plan, previewToken);
    console.log(JSON.stringify(report, null, 2));
    return report;
  });
}

function applyTaskMoveJournalOperation() {
  initializeExecutionBudget_();
  return withGlobalLock_(function() {
    assertNoActiveSyncRoundFence_('MOVE_OPERATION');
    const operation = parseTaskMoveOperation_(true);
    const state = loadStateForSync_();
    const entry = resolveTaskMoveJournalRef_(state, operation.journalRef);
    if (entry.revision !== operation.revision) {
      throw new Error('MOVE_OPERATION_STALE_REVISION: Journal changed; inspect and preview it again.');
    }
    const evidence = taskMoveOperationLiveEvidence_(state, entry);
    const liveToken = taskMoveOperationEvidenceDigest_(operation, entry, evidence);
    if (operation.previewToken !== liveToken) {
      throw new Error('MOVE_OPERATION_STALE_PREVIEW: Live evidence changed; preview again.');
    }
    const plan = taskMoveOperationPlan_(operation, entry, evidence);
    if (!plan.ok) throw new Error('MOVE_OPERATION_NOT_SAFE: ' + boundedMoveReason_(plan.code));
    // Receipt first.  A receipt failure leaves the loaded state untouched and
    // cannot result in a provider mutation because this API is journal-only.
    saveTaskMoveOperationReceipt_(operation, entry, state);
    if (operation.action === 'resume') {
      delete entry.journal.lastBlockedReason;
      delete entry.journal.lastBlockedAt;
      if (entry.journal.phase === 'creating' || entry.journal.phase === 'retry_create') {
        entry.journal.uncertainConfirmations = 0;
        entry.journal.lastRoundId = null;
      }
    } else if (operation.action === 'cancel') {
      delete state.taskMoveJournal[entry.gId];
      delete state.taskDeletionConflicts[entry.gId];
    } else {
      entry.journal.newMsId = plan.candidate.id;
      entry.journal.phase = 'created';
      entry.journal.uncertainConfirmations = 0;
      entry.journal.lastRoundId = null;
      delete entry.journal.lastBlockedReason;
      delete entry.journal.lastBlockedAt;
    }
    normalizeState_(state);
    saveState_(state);
    const report = taskMoveOperationPublicResult_(operation, entry, evidence, plan, liveToken);
    report.applied = true;
    report.note = 'Only the local move journal was updated; the next syncAll will revalidate before it may change the provider.';
    console.log(JSON.stringify(report, null, 2));
    return report;
  });
}

/* Threshold for "sync has gone quiet": three trigger intervals.  One slow
// round is normal (first builds are the documented worst case); three missed
// windows means rounds are systematically over budget. */
function syncStaleThresholdMinutes_() {
  return 3 * SYNC_TRIGGER_INTERVAL_MINUTES;
}

function maybeSendSyncStaleAlert_(state) {
  try {
    const stamp = state && state.health && state.health.lastSuccessfulSyncAt || null;
    const parsed = stamp === null ? null : Date.parse(stamp);
    // An unparsable stamp is treated as stale: a health signal that cannot be
    // read must fail loud, not silent.
    const ageMinutes = parsed === null || !isFinite(parsed) ? Infinity :
      (Date.now() - parsed) / 60000;
    if (!(ageMinutes >= syncStaleThresholdMinutes_())) return false;
    return sendSyncStaleAlert_({
      thresholdMinutes: syncStaleThresholdMinutes_(),
      lastSuccessfulSyncAt: stamp
    });
  } catch (e) {
    console.error('[Sync] Stale-sync alert failed: ' + e.message);
    return false;
  }
}

function healthCheck() {
  initializeExecutionBudget_();
  const issues = [];
  const roundFence = syncRoundFenceStatus_();
  let safety;
  try {
    safety = getSafetyConfig_();
  } catch (e) {
    const report = {
      ok: false,
      issues: [boundedSafetyConfigIssue_(e)],
      health: null,
      taskDeletion: null,
      taskMoves: null,
      listDeletion: null,
      listTombstoneIntegrityIssues: [],
      listTombstoneIntegrityIssueCount: 0,
      roundFence: roundFence
    };
    console.log(JSON.stringify(report, null, 2));
    return report;
  }
  if (!isAutoDiscoveryMode_(safety) && !safety.googleListIds.length) {
    issues.push('SYNC_GOOGLE_LIST_IDS is not configured; syncing and triggers are currently safety-locked.');
  }
  try {
    const auth = microsoftAuth_();
    if (!auth.hasAccess()) {
      issues.push(auth.mode === MS_AUTH_MODE_PERSONAL_ ?
        'MICROSOFT_PERSONAL_AUTH_REQUIRED: Open the setup wizard or run startAuthorization().' :
        'MICROSOFT_ADVANCED_AUTH_REQUIRED: Run resetMicrosoftAuthorization(), then startAuthorization().');
    }
  } catch (e) {
    const stableCode = String(e && e.message || '').indexOf('MICROSOFT_AUTH_MODE_INVALID') === 0 ?
      'MICROSOFT_AUTH_MODE_INVALID' : 'MICROSOFT_AUTH_CHECK_FAILED';
    issues.push(stableCode + ': Microsoft authorization configuration is not ready.');
  }
  const triggers = ScriptApp.getProjectTriggers().filter(function(trigger) {
    return trigger.getHandlerFunction() === 'syncAll';
  });
  if (!triggers.length) {
    issues.push('No syncAll trigger exists. Run createTrigger().');
  }
  const loaded = loadStateForInspection_();
  if (loaded.corrupt) {
    issues.push('State is corrupted: STATE_CORRUPT. Run exportRawSyncState() and pause syncing.');
  }
  const state = loaded.state;
  try {
    requireConfiguredListPairsApplied_(state, safety);
  } catch (e) {
    issues.push('Explicit list pairs are not ready: ' + e.message);
  }
  const faultCount = Object.keys(state.listFaults.g).length + Object.keys(state.listFaults.ms).length;
  if (faultCount) {
    issues.push(faultCount + ' lists are isolated. Run listSyncFaults().');
  }
  const taskDeletion = taskDeletionObservability_(state, safety);
  const taskMoves = taskMoveObservability_(state);
  const listDeletion = listDeletionObservability_(state, safety);
  if (listDeletionModeError_(safety)) {
    issues.push('SYNC_ALLOW_LIST_DELETIONS=true can be used only in auto mode; syncing will pause existing list journals first.');
  }
  if (listDeletion.journalPhases.orphan || listDeletion.journalPhases.blocked) {
    issues.push((listDeletion.journalPhases.orphan + listDeletion.journalPhases.blocked) +
      ' list-deletion journals cannot safely continue.');
  }
  const listTombstoneIntegrityIssues = loaded.listTombstoneIntegrityIssues ||
    listTombstoneIntegrityIssues_(state);
  if (listTombstoneIntegrityIssues.length) {
    issues.push(listTombstoneIntegrityIssues.length +
      ' list tombstone integrity errors (including bidirectional and alias symmetry checks); automatic recreation is conservatively blocked.');
  }
  if (taskDeletion.orphanDeletionJournals) {
    issues.push(taskDeletion.orphanDeletionJournals +
      ' deletion journals lack mappings; automatic creation is safely blocked. Restore or inspect state manually first.');
  }
  if (taskDeletion.blockedDeletionJournals) {
    issues.push(taskDeletion.blockedDeletionJournals +
      ' deletion journals have incomplete list pairing or inventory; they are isolated and will not delete.');
  }
  if (taskMoves.blockedJournals) {
    issues.push(taskMoves.blockedJournals +
      ' task-move journals are safely blocked. Run inspectTaskMoveJournals().');
  }
  if (taskMoves.legacyWithoutCorrelation) {
    issues.push(taskMoves.legacyWithoutCorrelation +
      ' legacy task-move journals have no correlation marker; they will not be adopted or recreated automatically. Run inspectTaskMoveJournals().');
  }
  const subtasks = loaded.corrupt ? null : subtaskObservability_(state);
  if (subtasks && (subtasks.createUncertain || subtasks.updateUncertain || subtasks.deletionJournals || subtasks.parentLoss)) {
    issues.push('Unresolved subtask operations exist. Run inspectSubtaskOperations(); do not retry creates.');
  }
  if (roundFence.active) {
    issues.push('An unfinished sync-round safety fence exists; the next syncAll will verify final commit or preserve baseline proof before recovering safely.');
  }
  // §3.6: a budget-exhausted round commits no final state, so a permanently
  // half-finished sync used to look healthy here.  Only flag a *previously
  // working* deployment that went quiet — a never-synced install is covered by
  // the trigger/mapping issues above and by the wizard flow.
  if (state.health && state.health.lastSuccessfulSyncAt) {
    const lastSync = Date.parse(state.health.lastSuccessfulSyncAt);
    const ageMinutes = isFinite(lastSync) ? (Date.now() - lastSync) / 60000 : Infinity;
    if (ageMinutes >= syncStaleThresholdMinutes_()) {
      issues.push('No successful sync in the last ' + Math.floor(ageMinutes) +
        ' minutes (threshold ' + syncStaleThresholdMinutes_() +
        '). Rounds may be exceeding the execution time budget; nothing is lost, but syncing is paused until a round fits.');
    }
  }
  const report = {
    ok: issues.length === 0,
    issues: issues,
    health: state.health,
    taskDeletion: taskDeletion,
    taskMoves: taskMoves,
    subtasks: subtasks,
    listDeletion: listDeletion,
    // WO-11: isolated field-merge conflicts become operator-visible.  A count
    // only; conflicts are already quarantined and never surfaced as raw IDs.
    fieldConflicts: loaded.corrupt ? 0 : ordinaryObservability_(state).fieldConflicts,
    // These are bounded reason codes, deliberately not IDs or names.  Keeping
    // both directional codes visible makes a one-sided reservation diagnosable
    // without exposing task/list contents in a health report.
    listTombstoneIntegrityIssues: listTombstoneIntegrityIssues,
    listTombstoneIntegrityIssueCount: listTombstoneIntegrityIssues.length,
    roundFence: roundFence
  };
  console.log(JSON.stringify(report, null, 2));
  return report;
}

function exportSyncState() {
  const loaded = loadStateForInspection_();
  if (loaded.corrupt) {
    console.error('[Export] State is corrupted. Use exportRawSyncState() instead.');
    return { error: 'STATE_CORRUPT' };
  }
  console.log('[Export] Sync state returned directly; raw state is omitted from execution logs.');
  return loaded.state;
}

function exportRawSyncState() {
  const props = PropertiesService.getUserProperties();
  const all = props.getProperties();
  const raw = {};
  Object.keys(all).forEach(function(key) {
    if (key === STATE_KEY + '_manifest' || key === SUCCESSFUL_ROUND_MANIFEST_KEY ||
        key === TASK_CREATE_PROGRESS_KEY ||
        key === ROUND_FENCE_KEY || key.indexOf(STATE_KEY + '_gen_') === 0) {
      raw[key] = all[key];
    }
  });
  const bundle = {
    warning: 'SENSITIVE_STATE_EXPORT: handle this raw state as private data and do not share it.',
    exportedAt: new Date().toISOString(),
    properties: raw
  };
  // The exported keys are state-only (manifest, generation blobs, create
  // progress, round fence): mappings, tombstones and journal evidence carry
  // provider IDs, but no OAuth token or credential key is ever included.  The
  // warning says exactly that instead of over-claiming "OAuth state".
  console.warn('[Export] WARNING: raw state contains sync mappings, tombstones and journal evidence with provider IDs — handle as private data. It contains no OAuth tokens or credentials.');
  return bundle;
}

function restorePreviousSyncState() {
  initializeExecutionBudget_();
  return withGlobalLock_(function() {
    assertNoActiveSyncRoundFence_('STATE_RESTORE');
    const current = loadStateForSync_();
    assertNoAnyDeletionJournals_(current, 'STATE_RESTORE');
    const props = PropertiesService.getUserProperties();
    const successful = successfulRoundManifest_(props);
    if (!successful) {
      throw new Error('STATE_RESTORE_UNAVAILABLE: No verifiable successful-sync-round snapshot exists yet.');
    }
    const currentGeneration = currentStateGeneration_(props);
    // If the main state is the current successful final commit, restore the
    // prior successful commit. Otherwise it is a failed/catch checkpoint and
    // recovery returns to the most recent successful commit.
    const target = currentGeneration === successful.current.generation ? successful.previous : successful.current;
    if (!target) {
      throw new Error('STATE_RESTORE_UNAVAILABLE: No earlier successful sync round is available to restore.');
    }
    const previous = loadStateGeneration_(props, target.generation, 'STATE_RESTORE_CORRUPT');
    assertNoAnyDeletionJournals_(previous, 'STATE_RESTORE');
    assertTombstoneEvidencePreserved_(current, previous);
    assertActiveDeletionEvidencePreserved_(current, previous);
    saveState_(previous);
    console.log('[Restore] Target successful sync round copied to current state. Run dryRunReport() first.');
  });
}

function importSyncState(jsonString) {
  initializeExecutionBudget_();
  return withGlobalLock_(function() {
    assertNoActiveSyncRoundFence_('IMPORT');
    const current = loadStateForSync_();
    assertNoAnyDeletionJournals_(current, 'IMPORT');
    let parsed;
    try {
      parsed = typeof jsonString === 'string' ? JSON.parse(jsonString) : jsonString;
    } catch (e) {
      throw new Error('IMPORT_INVALID_JSON: Imported content is not valid JSON.');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('IMPORT_INVALID_STATE: Imported content must be a state JSON object.');
    }
    validateImportedState_(parsed);
    const normalized = normalizeState_(parsed);
    assertNoAnyDeletionJournals_(normalized, 'IMPORT');
    assertTombstoneEvidencePreserved_(current, normalized);
    assertActiveDeletionEvidencePreserved_(current, normalized);
    saveState_(normalized);
    console.log('[Import] State imported. Run dryRunReport() to confirm before enabling syncAll.');
  });
}

function listSyncFaults() {
  const loaded = loadStateForInspection_();
  if (loaded.corrupt) {
    console.log(JSON.stringify({
      error: 'STATE_CORRUPT',
      note: 'State exists but cannot be read. Run exportRawSyncState() and pause syncing.'
    }, null, 2));
    return;
  }
  const state = loaded.state;
  const faults = [];
  Object.keys(state.listFaults.ms).forEach(function(msId) {
    const f = state.listFaults.ms[msId];
    faults.push({
      side: 'microsoft',
      msListId: msId,
      reason: f.reason,
      at: f.at,
      googleListId: f.gListId || null,
      googleListTitle: f.gListTitle || null,
      affectedMappings: countAffectedMappings_(state, f.gListId || null, msId),
      suggestion: f.gListId
        ? 'Set Script Property REPAIR_GOOGLE_LIST_ID=' + f.gListId + ' first, then run repairFaultedListFromProperty().'
        : 'Google list ID is missing; keep the list isolated and inspect state manually first.'
    });
  });
  Object.keys(state.listFaults.g).forEach(function(gId) {
    const f = state.listFaults.g[gId];
    faults.push({
      side: 'google',
      gListId: gId,
      reason: f.reason,
      at: f.at,
      microsoftListId: f.msListId || null,
      microsoftListTitle: f.msListTitle || null,
      affectedMappings: countAffectedMappings_(state, gId, f.msListId || null),
      suggestion: 'Set Script Property REPAIR_GOOGLE_LIST_ID=' + gId + ' first, then run repairFaultedListFromProperty().'
    });
  });
  console.log(JSON.stringify({
    faultCount: faults.length,
    faults: faults,
    note: 'While lists are isolated, syncAll skips them and does not delete tasks.'
  }, null, 2));
}

function repairFaultedListByGoogleId(gListId) {
  initializeExecutionBudget_();
  return withGlobalLock_(function() {
    assertNoActiveSyncRoundFence_('REPAIR');
    const state = loadStateForSync_();
    const targets = [];
    Object.keys(state.listFaults.ms).forEach(function(msId) {
      const f = state.listFaults.ms[msId];
      if ((f.gListId || '') === gListId) {
        targets.push({ gListId: gListId, msListId: msId });
      }
    });
    if (state.listFaults.g[gListId]) {
      const msListId = resolveFaultedGoogleListPair_(state, gListId, state.listFaults.g[gListId]);
      targets.push({
        gListId: gListId,
        msListId: msListId
      });
    }
    if (!targets.length) {
      console.warn('[Repair] No fault found for Google list ID "' + gListId + '". Run listSyncFaults().');
      return;
    }
    const exactTargets = {};
    targets.forEach(function(target) {
      // An MS-side fault may itself carry a stale counterpart. Resolve it
      // against the current map/provenance too; conflicting evidence is not a
      // license to reset either pair.
      const msListId = resolveFaultedGoogleListPair_(state, target.gListId,
        target.msListId ? { msListId: target.msListId } : null);
      const key = listPairKey_(target.gListId, msListId || '');
      exactTargets[key] = { gListId: target.gListId, msListId: msListId };
    });
    const resolvedTargets = Object.keys(exactTargets).sort().map(function(key) { return exactTargets[key]; });
    // Preflight every affected exact pair before preservation/removal begins.
    // This avoids a second ambiguous/fenced target causing a partial repair.
    resolvedTargets.forEach(function(t) {
      assertNoDeletionJournalForListPair_(state, t.gListId, t.msListId);
      assertNoListLifecycleForPair_(state, t.gListId, t.msListId);
    });
    resolvedTargets.forEach(function(t) {
      resetListPairing_(state, t.gListId, t.msListId);
    });
    normalizeState_(state);
    saveState_(state);
    console.log('[Repair] Reset pairing for Google list ID "' + gListId + '".');
    console.log('[Repair] If SYNC_LIST_PAIRS_JSON is configured, validate and apply it again; otherwise the next round may create a new list. Run dryRunReport() first.');
  });
}

function repairFaultedListFromProperty() {
  initializeExecutionBudget_();
  const gListId = PropertiesService.getScriptProperties().getProperty('REPAIR_GOOGLE_LIST_ID');
  if (!gListId) {
    throw new Error('Set REPAIR_GOOGLE_LIST_ID in Script Properties first.');
  }
  return repairFaultedListByGoogleId(gListId);
}

function clearAllListFaultsAndPrepareResync() {
  initializeExecutionBudget_();
  return withGlobalLock_(function() {
    assertNoActiveSyncRoundFence_('REPAIR');
    const state = loadStateForSync_();
    const faultedG = {};
    const faultedMs = {};
    Object.keys(state.listFaults.g).forEach(function(gId) {
      faultedG[gId] = true;
      const f = state.listFaults.g[gId];
      if (f && f.msListId) faultedMs[f.msListId] = true;
    });
    Object.keys(state.listFaults.ms).forEach(function(msId) {
      faultedMs[msId] = true;
      const f = state.listFaults.ms[msId];
      if (f && f.gListId) faultedG[f.gListId] = true;
    });
    // Preflight before clearing any mapping/fault.  A prepared/paused journal
    // is durable evidence of a remote-delete intent and losing it could let a
    // later resync recreate the already deleted task.
    Object.keys(state.deletionJournal || {}).forEach(function(gTaskId) {
      const journal = state.deletionJournal[gTaskId];
      const mapping = state.g2m[gTaskId];
      if (journal && (faultedG[journal.gListId] || faultedMs[journal.msListId] ||
          (mapping && (faultedG[mapping.gListId] || faultedMs[mapping.msListId])))) {
        throw new Error('REPAIR_DELETION_JOURNAL_PENDING: Complete or manually inspect the deletion journal before clearing all faults. task=' + gTaskId);
      }
    });
    Object.keys(state.listMap).forEach(function(gListId) {
      const msListId = state.listMap[gListId];
      if (faultedG[gListId] || faultedMs[msListId]) {
        assertNoListLifecycleForPair_(state, gListId, msListId);
      }
    });
    Object.keys(state.listMap).forEach(function(gListId) {
      const msListId = state.listMap[gListId];
      if (faultedG[gListId] || faultedMs[msListId]) {
        preserveListPairMetaForRepair_(state, gListId, msListId);
      }
    });
    Object.keys(state.g2m).forEach(function(gTaskId) {
      const rec = state.g2m[gTaskId];
      if (!rec) return;
      if (faultedG[rec.gListId] || faultedMs[rec.msListId]) {
        removeMapping_(state, gTaskId, rec.msId);
      }
    });
    Object.keys(state.listMap).forEach(function(gListId) {
      const msListId = state.listMap[gListId];
      if (faultedG[gListId] || faultedMs[msListId]) {
        delete state.listMap[gListId];
      }
    });
    state.listFaults = { g: {}, ms: {} };
    normalizeState_(state);
    saveState_(state);
    console.log('[Repair] Cleared all list-fault markers and reset pairing for affected lists.');
    console.log('[Repair] If SYNC_LIST_PAIRS_JSON is configured, validate and apply it again; otherwise the next round will be handled as an initial sync.');
    console.log('[Repair] Without explicit pairing, this may create new lists or duplicate tasks. Run dryRunReport() first to confirm.');
  });
}
