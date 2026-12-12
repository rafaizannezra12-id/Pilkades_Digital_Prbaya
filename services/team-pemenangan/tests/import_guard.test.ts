import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { validateSnapshotCounts } from "../src/import-guard.ts";

Deno.test("accepts only a complete DPT and TPS snapshot",()=>{
 assertEquals(validateSnapshotCounts({expectedVoters:11187,receivedVoters:11187,stagedVoters:11187,expectedTps:23,stagedTps:23}),null);
});
Deno.test("rejects a short or duplicate-inflated voter transfer",()=>{
 assertEquals(validateSnapshotCounts({expectedVoters:11187,receivedVoters:11186,stagedVoters:11186,expectedTps:23,stagedTps:23}),"received_voter_count_mismatch");
 assertEquals(validateSnapshotCounts({expectedVoters:11187,receivedVoters:11187,stagedVoters:11186,expectedTps:23,stagedTps:23}),"staged_voter_count_mismatch");
});
Deno.test("rejects incomplete TPS references and empty snapshots",()=>{
 assertEquals(validateSnapshotCounts({expectedVoters:11187,receivedVoters:11187,stagedVoters:11187,expectedTps:23,stagedTps:22}),"staged_tps_count_mismatch");
 assertEquals(validateSnapshotCounts({expectedVoters:0,receivedVoters:0,stagedVoters:0,expectedTps:23,stagedTps:23}),"empty_expected_snapshot");
});
