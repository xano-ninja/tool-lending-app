<script lang="ts">
  import type { BorrowingStatus } from "$lib/api";
  import { suspendedUntil } from "$lib/format";

  let { status }: { status: BorrowingStatus } = $props();
</script>

{#if !status.can_borrow}
  <div class="bg-destructive/10 text-destructive rounded-md px-3 py-2 text-sm">
    {#if status.suspension}
      Borrowing is suspended {suspendedUntil(status.suspension)}: {status.suspension.reason}.
    {:else if status.overdue_loans > 0}
      Return your overdue {status.overdue_loans === 1 ? "loan" : "loans"} before borrowing anything else.
    {:else}
      You have {status.open_loans} loans and requests open, the most a member can have. Return or cancel one
      to borrow something else.
    {/if}
  </div>
{/if}
