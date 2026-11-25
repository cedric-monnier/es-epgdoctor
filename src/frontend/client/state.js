// state.js — the session state every other fragment reads. Only
// client/auth.js ever writes CURRENT_KEY/IS_MASTER/CAN_ADD_CHANNELS
// (on successful gate entry); everything else treats them as read-only.

export const STATE_JS = `
const STORAGE_KEY = 'epg_doctor_key';
const IMPERSONATION_BACKUP_KEY = 'epg_doctor_master_backup';
let CURRENT_KEY = null;
let IS_MASTER = false;
let IS_ADMIN = false; // master OU utilisateur avec le droit admin (onglet Stream, vumètres)
let CAN_ADD_CHANNELS = true;

function authHeaders() {
  return { 'Authorization': 'Bearer ' + CURRENT_KEY };
}
`;
