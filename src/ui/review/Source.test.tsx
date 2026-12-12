import {renderToStaticMarkup} from 'react-dom/server';
import {expect,test} from 'vitest';
import type {SourceText} from '../../domain/types';
import type {AnalysisClient} from '../../state/worker';
import {SourceSlice} from './Source';

const source=(time:number|null):SourceText=>({
  id:'source-1',text:'A source passage.',role:'user',branch:'active',
  conversation:'conversation-1',node:'node-1',part:0,parent:null,
  file:'conversations.json',time,
});
const client={} as AnalysisClient;

test('shows a timestamped extraction source as a labeled UTC ISO date',()=>{
  const html=renderToStaticMarkup(<SourceSlice client={client} source={source(1704067200.125)} policy={{}} removal={false} raw={false}/>);
  expect(html).toContain('Source date (UTC, ISO 8601): 2024-01-01T00:00:00.125Z');
});

test('shows unknown when the extraction source has no time',()=>{
  const html=renderToStaticMarkup(<SourceSlice client={client} source={source(null)} policy={{}} removal={false} raw={false}/>);
  expect(html).toContain('Source date (UTC, ISO 8601): unknown');
  expect(html).not.toContain('1970-01-01');
});
