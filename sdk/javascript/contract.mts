import { type Assessment, type Evidence, Ucap } from "@ucap/client";
export async function typedExample(client:Ucap) {
 const {id}=await client.register({name:"SDK smoke",fixture:"good",authorizeReadOnly:true});
 const job=await client.start(id);
 const assessment:Assessment=await client.wait(job.id);
 if(!assessment.report)throw Error("No report");
 const evidence:Evidence=await client.evidence(assessment.report.evidenceId);
 return {gate:assessment.report.gate,evidence};
}
// @ts-expect-error a registration must explicitly authorize read-only collection
void ((client:Ucap)=>client.register({name:"Invalid",fixture:"good"}));

export async function signedCiExample(client:Ucap,assetId:string,event:import("@ucap/client").CiEvent) {
 await client.submitCiEvent(assetId,event);
 return client.ciGate(assetId,event);
}
