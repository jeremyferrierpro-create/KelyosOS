-- specs/066 FR-004 : les routines publient leurs résultats dans
-- kernel_notifications — deux kinds/entity_kind supplémentaires.
ALTER TABLE "kernel_notifications" DROP CONSTRAINT IF EXISTS "kernel_notifications_kind_chk";
ALTER TABLE "kernel_notifications" ADD CONSTRAINT "kernel_notifications_kind_chk" CHECK ("kind" IN (
  'invoice_overdue', 'invoice_due_soon',
  'deliverable_overdue', 'deliverable_due_soon', 'deliverable_blocked',
  'approval_pending', 'approval_expiring', 'mission_awaiting_approval',
  'orchestrated_blocked', 'orchestrated_timed_out',
  'deal_expected_close',
  'followup_due', 'installment_due',
  'routine_result', 'routine_approval_pending'
));
ALTER TABLE "kernel_notifications" DROP CONSTRAINT IF EXISTS "kernel_notifications_entity_kind_chk";
ALTER TABLE "kernel_notifications" ADD CONSTRAINT "kernel_notifications_entity_kind_chk" CHECK (
  "entity_kind" IN ('document', 'deliverable', 'mission', 'approval', 'orchestrated', 'deal', 'followup', 'installment', 'voice_routine')
);
