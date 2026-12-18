const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const monthPattern = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const datePattern = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
const planKinds = new Set(["salary","extra","expense","recurring","installment","transfer"]);
const networks = new Set(["visa","mastercard"]);
const accountTypes = new Set(["Banco","Billetera virtual","Efectivo","Otro"]);
const object = value => value != null && typeof value === "object" && !Array.isArray(value);
const list = value => Array.isArray(value) ? value.filter(object) : [];
const text = (value,length) => typeof value === "string" ? value.slice(0,length) : "";
const validId = value => typeof value === "string" && idPattern.test(value);
const validDate = value => typeof value === "string" && datePattern.test(value);
const validMonth = value => typeof value === "string" && monthPattern.test(value);
const cents = (value,min = 0) => Number.isSafeInteger(value) && value >= min && value <= 99999999999900;
const card = value => networks.has(value) ? value : "";
function onlyUnique(entries) {
  return [...new Map(entries.map(item => [item.id,item])).values()];
}
export function normalizeSnapshot(source) {
  const snapshot = object(source) ? source : {};
  const accounts = onlyUnique(list(snapshot.accounts).filter(account =>
    validId(account.id) && cents(account.opening,-99999999999900)
  ).map(account => ({
    id:account.id,name:text(account.name,80),opening:account.opening,
    type:accountTypes.has(account.type) ? account.type : "Otro",
    ...(Array.isArray(account.cards) ? {cards:[...new Set(account.cards.filter(network => networks.has(network)))]} : {})
  })));
  const accountIds = new Set(accounts.map(account => account.id));
  const plans = onlyUnique(list(snapshot.plans).filter(plan =>
    validId(plan.id) && planKinds.has(plan.kind) && validDate(plan.date) && cents(plan.amount,1)
  ).map(plan => ({
    id:plan.id,name:text(plan.name,90),amount:plan.amount,kind:plan.kind,date:plan.date,
    account:accountIds.has(plan.account) ? plan.account : "",
    destination:accountIds.has(plan.destination) ? plan.destination : "",
    card:card(plan.card),cardCash:plan.cardCash === true,
    count:Number.isInteger(plan.count) && plan.count >= 1 && plan.count <= 120 ? plan.count : 1,
    end:validMonth(plan.end) ? plan.end : "",consumed:validDate(plan.consumed) ? plan.consumed : "",
    category:text(plan.category,60)
  })));
  const planIds = new Set(plans.map(plan => plan.id));
  const posted = {};
  for (const [key,entry] of Object.entries(object(snapshot.posted) ? snapshot.posted : {})) {
    const [id,month,extra] = key.split("/");
    if (extra !== undefined || !planIds.has(id) || !validMonth(month) || !object(entry) ||
        !accountIds.has(entry.account) || !validDate(entry.date) || !cents(entry.amount,1)) continue;
    posted[key] = {date:entry.date,account:entry.account,amount:entry.amount,
      card:card(entry.card),cardAccount:accountIds.has(entry.cardAccount) ? entry.cardAccount : ""};
  }
  const goals = onlyUnique(list(snapshot.goals).filter(goal =>
    validId(goal.id) && cents(goal.target,1) && cents(goal.saved)
  ).map(goal => ({
    id:goal.id,name:text(goal.name,80),target:goal.target,saved:goal.saved,date:validDate(goal.date) ? goal.date : ""
  })));
  return {accounts,plans,posted,goals};
}
