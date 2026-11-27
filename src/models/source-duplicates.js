// source-duplicates.js — repérage et fusion des fiches qui désignent la même source EPG (1.10.91).
// Cédric, 2026-11-27 : « on ne doit pas pouvoir avoir deux chaînes avec le même EPG source ».
//
// Règles de prudence :
//  - la fiche conservée est celle qui porte des données (programmes, ad load…) ; à égalité, la plus récemment contrôlée ;
//  - une fiche en double n'est supprimée QUE si elle n'a aucune ligne en base sous son propre channel_uuid ;
//  - jamais deleteSourceAndAllData ici : elle supprime aussi par channel_id, partagé avec la fiche conservée ;
//  - les plateformes de distribution sont fusionnées sur la fiche conservée, et les listes d'accès des comptes
//    qui citaient l'identifiant supprimé reçoivent celui de la fiche conservée.
import { listSources, groupDuplicateSources, deleteSource, normalizeDistributionPlatforms } from './sources.js';
import { listUsers, updateUser } from './users.js';

const TABLES_WITH_UUID = ['programs', 'ad_load_daily', 'ad_load_hourly', 'ad_load_breaks', 'monetization_daily'];

async function countRows(db, uuid) {
  let total = 0; const by = {};
  for (const t of TABLES_WITH_UUID) {
    try {
      const r = await db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE channel_uuid = ?`).bind(uuid).first();
      by[t] = (r && r.n) || 0; total += by[t];
    } catch { by[t] = null; }
  }
  return { total, by };
}

export async function planDuplicateMerge(env) {
  const kv = env.EPGDOCTOR_USERS;
  const groups = groupDuplicateSources(await listSources(kv));
  const plan = [];
  for (const g of groups) {
    const rows = {};
    for (const s of g) rows[s.id] = env.DB ? await countRows(env.DB, s.id) : { total: 0, by: {} };
    const sorted = [...g].sort((a, b) => (rows[b.id].total - rows[a.id].total) || (b.lastCheckedAt || '').localeCompare(a.lastCheckedAt || '') || (a.createdAt || '').localeCompare(b.createdAt || ''));
    const [keep, ...dupes] = sorted;
    const platforms = normalizeDistributionPlatforms(g.flatMap((s) => s.distributionPlatforms || []));
    plan.push({
      name: keep.name, channel_id: keep.channelId || null,
      keep: { id: keep.id, url: keep.url, rows: rows[keep.id].total },
      merged_platforms: platforms,
      duplicates: dupes.map((d) => ({ id: d.id, url: d.url, platforms: d.distributionPlatforms || [], rows: rows[d.id].total, action: rows[d.id].total === 0 ? 'fusionner puis supprimer' : 'laisser (données sous son identifiant : à traiter à la main)' })),
    });
  }
  return plan;
}

export async function mergeDuplicateSources(env, { dryRun = true } = {}) {
  const kv = env.EPGDOCTOR_USERS;
  const plan = await planDuplicateMerge(env);
  if (dryRun) return { dry_run: true, groups: plan.length, plan };
  const done = [];
  for (const g of plan) {
    const removable = g.duplicates.filter((d) => d.rows === 0);
    if (!removable.length) { done.push({ name: g.name, merged: 0, skipped: g.duplicates.length }); continue; }
    // plateformes + réglages manquants sur la fiche conservée
    const raw = await kv.get(`source:${g.keep.id}`);
    const keep = raw ? JSON.parse(raw) : null;
    if (!keep) continue;
    keep.distributionPlatforms = g.merged_platforms;
    for (const d of removable) {
      const draw = await kv.get(`source:${d.id}`);
      const dup = draw ? JSON.parse(draw) : null;
      if (!dup) continue;
      for (const f of ['logoUrl', 'playerUrl', 'okastFastChannelUuid']) if (!keep[f] && dup[f]) keep[f] = dup[f];
      if ((!keep.broadpeakServices || !keep.broadpeakServices.length) && dup.broadpeakServices && dup.broadpeakServices.length) keep.broadpeakServices = dup.broadpeakServices;
    }
    await kv.put(`source:${keep.id}`, JSON.stringify(keep));
    const users = await listUsers(kv);
    for (const d of removable) {
      for (const u of users) {
        const patch = {};
        for (const f of ['channelIds', 'epgAlertChannelIds']) {
          if (Array.isArray(u[f]) && u[f].includes(d.id)) patch[f] = [...new Set(u[f].map((x) => (x === d.id ? keep.id : x)))];
        }
        if (Object.keys(patch).length) await updateUser(kv, u.id, patch);
      }
      await deleteSource(kv, d.id);
    }
    done.push({ name: g.name, merged: removable.length, skipped: g.duplicates.length - removable.length });
  }
  return { dry_run: false, groups: plan.length, done };
}
