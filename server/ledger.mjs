import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {chmodSync,lstatSync,realpathSync} from 'node:fs';
import {dirname,isAbsolute,join,basename} from 'node:path';
import {SafeError} from './errors.mjs';
const require=createRequire(import.meta.url);
const paused=()=>new SafeError(503,'Provider usage is unresolved. Reconcile the private ledger before another request.');

export function openLedger({path,requests,tokens,bound,clock=Date.now}){
  if(![requests,tokens,bound].every(value=>Number.isSafeInteger(value)&&value>0))throw new Error('Budget limits must be positive safe integers.');
  if(!isAbsolute(path))throw new Error('Choose an absolute private SQLite ledger path.');
  const parent=realpathSync(dirname(path));
  if((lstatSync(parent).mode & 0o077)!==0)throw new Error('The ledger directory must be private to the current user.');
  const target=join(parent,basename(path));
  const {DatabaseSync}=require('node:sqlite');
  for(const file of [target,target+'.lock']){
    try{if(!lstatSync(file).isFile())throw new Error('Ledger files must be ordinary files.');}
    catch(error){if(error.code!=='ENOENT')throw error;}
  }
  const lock=new DatabaseSync(target+'.lock');let db;
  try{
    chmodSync(target+'.lock',0o600);
    lock.exec('BEGIN IMMEDIATE');
    db=new DatabaseSync(target);chmodSync(target,0o600);
    db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS calls (
        id TEXT PRIMARY KEY, client TEXT NOT NULL, packet TEXT NOT NULL, started INTEGER NOT NULL,
        tokens INTEGER NOT NULL, output INTEGER, state TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS calls_time ON calls(started);
      CREATE INDEX IF NOT EXISTS calls_state ON calls(state);
      UPDATE calls SET state='unknown' WHERE state='pending';`);
  }catch(error){db?.close();lock.close();throw error;}
  function ambiguous(){return Boolean(db.prepare("SELECT 1 FROM calls WHERE state='unknown' LIMIT 1").get());}
  function reserve(client,packet){
    db.exec('BEGIN IMMEDIATE');
    try{
      if(ambiguous())throw paused();
      const now=clock();
      if(db.prepare("SELECT 1 FROM calls WHERE state='pending' AND packet=? LIMIT 1").get(packet))
        throw new SafeError(409,'This packet already has a request in progress.');
      const inFlight=db.prepare("SELECT COUNT(*) AS n FROM calls WHERE state='pending'").get().n;
      const minute=db.prepare('SELECT COUNT(*) AS n FROM calls WHERE started>?').get(now-60000).n;
      if(inFlight>=2 || minute>=10)throw new SafeError(429,'The gateway concurrency or per-minute limit has been reached.');
      const window=db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(tokens),0) AS total FROM calls WHERE started>?').get(now-86_400_000);
      if(window.n>=requests || window.total>tokens-bound)throw new SafeError(429,'The rolling 24-hour request or token budget is exhausted.');
      const id=randomUUID();
      db.prepare("INSERT INTO calls(id,client,packet,started,tokens,state) VALUES(?,?,?,?,?,'pending')").run(id,client,packet,now,bound);
      db.exec('COMMIT');return id;
    }catch(error){db.exec('ROLLBACK');throw error;}
  }
  function settle(id,input,output){
    if(!Number.isSafeInteger(input)||input<0||input>bound||!Number.isSafeInteger(output)||output<0)
      db.prepare("UPDATE calls SET state='unknown' WHERE id=? AND state='pending'").run(id);
    else db.prepare("UPDATE calls SET state='settled',tokens=?,output=? WHERE id=? AND state='pending'").run(input,output,id);
  }
  return {reserve,settle,ambiguous,close(){try{db.close();}finally{lock.close();}}};
}
