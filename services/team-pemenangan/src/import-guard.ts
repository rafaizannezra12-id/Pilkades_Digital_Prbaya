export type SnapshotCounts = { expectedVoters:number; receivedVoters:number; stagedVoters:number; expectedTps:number; stagedTps:number };

export function validateSnapshotCounts(counts:SnapshotCounts):string|null {
  const values=Object.values(counts);
  if(values.some(value=>!Number.isSafeInteger(value)||value<0))return "invalid_snapshot_count";
  if(counts.expectedVoters<1||counts.expectedTps<1)return "empty_expected_snapshot";
  if(counts.receivedVoters!==counts.expectedVoters)return "received_voter_count_mismatch";
  if(counts.stagedVoters!==counts.expectedVoters)return "staged_voter_count_mismatch";
  if(counts.stagedTps!==counts.expectedTps)return "staged_tps_count_mismatch";
  return null;
}
