import { PUBLISHING_PROVIDER_IDS as providers, PUBLISHING_STATUS } from "./publishingTypes.js";

export const hubLabels = Object.freeze({
  facebook: "Facebook Page", instagram: "Instagram account",
  pinterest: "Pinterest account", threads: "Threads account",
});

// An unassigned draft can adopt Hub on explicit selection. Never move existing destinations.
export function canChooseHub(draft) {
  if (!draft || draft.providerJobId || draft.scheduledAt || draft.publishedAt) return false;
  if (draft.provider === providers.GHL_HUB) return true;
  return draft.provider === providers.MUAPI && draft.status === PUBLISHING_STATUS.DRAFT
    && !draft.platforms?.length && !Object.values(draft.accountIds || {}).some(Boolean)
    && !Object.values(draft.platformOverrides || {}).some(value => value?.accountId);
}

export function hubChoices(accounts, platform) {
  return accounts.filter(account => account.provider === providers.GHL_HUB
    && account.connected === true && account.platform === platform);
}

export function hubSelection(draft, accounts, platform, id) {
  if (!canChooseHub(draft) || !Object.hasOwn(hubLabels, platform)) {
    throw new Error("This draft cannot switch to that destination.");
  }
  const platforms = new Set(draft.platforms);
  const accountIds = { ...draft.accountIds };
  const platformOverrides = { ...draft.platformOverrides };
  if (id === "" && platforms.has(platform)) {
    platforms.delete(platform);
    delete accountIds[platform];
    delete platformOverrides[platform];
  } else {
    const account = hubChoices(accounts, platform).find(item => item.id === id);
    if (!account) throw new Error("Choose a connected Hub account for this platform.");
    platforms.add(platform);
    accountIds[platform] = account.id;
    platformOverrides[platform] = { ...platformOverrides[platform], accountId: account.id, accountName: account.name };
  }
  return { platforms: [...platforms], accountIds, platformOverrides };
}
