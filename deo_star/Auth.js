const UP = () => PropertiesService.getUserProperties();
const SP = () => PropertiesService.getScriptProperties();
const KEY_EMAIL = 'JIRA_EMAIL';
const KEY_API_TOKEN = 'JIRA_API_TOKEN';

function JiraAuth_readCredentialsFrom_(store, source) {
  const email = String(store.getProperty(KEY_EMAIL) || '').trim();
  const apiToken = String(store.getProperty(KEY_API_TOKEN) || '').trim();
  return {
    configured: !!(email && apiToken),
    email: email,
    apiToken: apiToken,
    source: source
  };
}

function JiraAuth_propertyValues_(email, apiToken) {
  const values = {};
  values[KEY_EMAIL] = String(email || '').trim();
  values[KEY_API_TOKEN] = String(apiToken || '').trim();
  return values;
}

function JiraAuth_getCredentials_() {
  const scriptProperties = SP();
  const scriptCredentials = JiraAuth_readCredentialsFrom_(scriptProperties, 'script');
  if (scriptCredentials.configured) return scriptCredentials;

  const legacyCredentials = JiraAuth_readCredentialsFrom_(UP(), 'legacy_user');
  if (legacyCredentials.configured) {
    try {
      scriptProperties.setProperties(
        JiraAuth_propertyValues_(legacyCredentials.email, legacyCredentials.apiToken)
      );
      legacyCredentials.source = 'script_migrated';
    } catch (err) {
      console.warn(
        '[JiraAuth_getCredentials_] Could not migrate legacy Jira credentials:',
        err && err.message ? err.message : err
      );
    }
    return legacyCredentials;
  }

  throw new Error(
    'Jira sync credentials are not configured for this deployment. ' +
    'Add JIRA_EMAIL and JIRA_API_TOKEN under Apps Script Project Settings > Script Properties.'
  );
}

function JiraAuth_getCredentialStatus_() {
  const scriptCredentials = JiraAuth_readCredentialsFrom_(SP(), 'script');
  const legacyCredentials = JiraAuth_readCredentialsFrom_(UP(), 'legacy_user');
  const active = scriptCredentials.configured ? scriptCredentials : legacyCredentials;
  return {
    configured: !!active.configured,
    source: active.configured ? active.source : '',
    email: active.configured ? active.email : '',
    scriptConfigured: scriptCredentials.configured,
    legacyUserConfigured: legacyCredentials.configured
  };
}

function setJiraCredentials(email, apiToken) {
  const values = JiraAuth_propertyValues_(email, apiToken);
  if (!values[KEY_EMAIL] || !values[KEY_API_TOKEN]) {
    throw new Error('Provide email and API token.');
  }

  SP().setProperties(values);
  UP().deleteProperty(KEY_EMAIL);
  UP().deleteProperty(KEY_API_TOKEN);
  return JiraAuth_getCredentialStatus_();
}

function clearJiraCredentials() {
  SP().deleteProperty(KEY_EMAIL);
  SP().deleteProperty(KEY_API_TOKEN);
  UP().deleteProperty(KEY_EMAIL);
  UP().deleteProperty(KEY_API_TOKEN);
  return JiraAuth_getCredentialStatus_();
}

function getAuthHeaders_() {
  const credentials = JiraAuth_getCredentials_();
  const basic = Utilities.base64Encode(`${credentials.email}:${credentials.apiToken}`);
  return { 'Authorization': `Basic ${basic}`, 'Accept': 'application/json' };
}

function saveJiraCreds(email, apiToken) {
  return setJiraCredentials(email, apiToken);
}
function debugJiraCreds() {
  const status = JiraAuth_getCredentialStatus_();
  Logger.log(JSON.stringify(status));
  return status;
}
function resetJiraCreds() { clearJiraCreds(); }
