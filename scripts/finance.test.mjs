import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { normalizeSnapshot } from "../web/snapshot.js";

const bankId = "6202d19a-2e2d-47e1-abc6-f75a71413fce";
const planId = "536f07d1-4363-406d-98d6-93843a5731dd";
const goalId = "1d4141e1-7fa2-473b-8f04-5cc39264980f";

test("Only valid numbers and IDs enter a shared snapshot", () => {
  const payload = normalizeSnapshot({
    accounts:[{id:bankId,name:"BBVA",opening:5000,type:"Banco",cards:["visa","unknown"]}],
    plans:[{id:planId,account:bankId,kind:"installment",date:"2026-12-10",amount:1000,
      count:'3"><img src=x>',card:"visa"}],
    posted:{[planId + "/2026-12"]:{account:bankId,date:"2026-12-11",amount:1000},
      "unrelated/2026-12":{account:bankId,date:"2026-12-12",amount:1000}},
    goals:[{id:goalId,target:'"><img src=x>',saved:10}]
  });
  assert.deepEqual(payload.accounts[0].cards,["visa"]);
  assert.equal(payload.plans[0].count,1);
  assert.deepEqual(Object.keys(payload.posted),[planId + "/2026-12"]);
  assert.equal(payload.goals.length,0);
});

test("The synchronized app preserves credit payments and never reads local prototype data", () => {
  const html = readFileSync(new URL("../web/index.html",import.meta.url),"utf8");
  const script = html.match(/<script>([\s\S]+)<\/script>/)[1];
  const nodes = {};
  const ctx = vm.createContext({
    window:{},
    document:{
      body:{classList:{contains:() => true}},
      getElementById:id => nodes[id] ??= {addEventListener(){}},
      querySelectorAll:() => []
    },
    localStorage:{getItem(){ assert.fail("Cloud mode must not read local finance data"); }},
    assert,structuredClone
  });
  vm.runInContext(script,ctx);
  ctx.snapshot = normalizeSnapshot({
    accounts:[{id:bankId,name:"BBVA",type:"Banco",opening:25000}],
    plans:[{id:planId,name:"Compra",account:bankId,kind:"expense",amount:8000,date:"2026-01-10",
      card:"visa",cardCash:true}],
    posted:{[planId + "/2026-01"]:{date:"2026-01-10",account:bankId,amount:8000,
      card:"visa",cardAccount:bankId}}
  });
  vm.runInContext(`
    const zone = {id:"private-zone",name:"Personal",snapshot};
    window.financeApp.setSpace([zone],zone);
    selectedMonth = "2026-01";
    assert.equal(getRows().length,1);
    assert.equal(totalsFor(getRows()).pendingExpense,0);
    assert.equal(accountBalance(data,getAccounts()[0]),17000);
    assert.match(renderMovements(),/Al contado/);
    window.financeApp.setSpace([zone],{id:"other-zone",snapshot:{accounts:[],plans:[],goals:[],posted:{}}});
    assert.equal(getRows().length,0);
    assert.equal(getAccounts().length,0);
  `,ctx);
});
