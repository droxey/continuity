import {test,assert} from "vitest";
import * as flow from "./stages";
test("validation and privacy approval gate navigation", () => {
  assert.strictEqual(typeof flow.availableStage, "function","review gates must exist");
  assert.strictEqual(flow.availableStage(null,false,false,false),0);
  assert.strictEqual(flow.availableStage({blocked:true},true,true,true),1);
  assert.strictEqual(flow.availableStage({blocked:false},false,true,true),1);
  assert.strictEqual(flow.availableStage({blocked:false},true,false,false),2);
  assert.strictEqual(flow.availableStage({blocked:false},true,true,false),3);
  assert.strictEqual(flow.availableStage({blocked:false},true,true,true),4);
});
