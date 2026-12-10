<script lang="ts">
  import { Badge } from "$lib/components/ui/badge/index.js";
  import { Button } from "$lib/components/ui/button/index.js";
  import BorrowingNotice from "$lib/components/borrowing-notice.svelte";
  import {
    cancelLoan,
    leaveWaitlist,
    myBorrowing,
    myLoans,
    myWaitlist,
    type BorrowingStatus,
    type MyLoan,
    type MyWaitlistEntry,
  } from "$lib/api";
  import {
    daysLate,
    errorMessage,
    formatDate,
    formatTimestamp,
    holdUntil,
    inLine,
    isOverdue,
    loanLabel,
    loanVariant,
  } from "$lib/format";
  import { session } from "$lib/session.svelte";

  let loans = $state<MyLoan[]>([]);
  let waitlist = $state<MyWaitlistEntry[]>([]);
  let borrowing = $state<BorrowingStatus | null>(null);
  let error = $state("");
  let actionError = $state("");
  let cancelling = $state<number | null>(null);
  let loading = $state(true);

  const current = $derived(
    loans
      .filter((l) => l.status === "requested" || l.status === "approved" || l.status === "out")
      .sort((a, b) => Number(isOverdue(b)) - Number(isOverdue(a))),
  );
  const past = $derived(loans.filter((l) => ["returned", "rejected", "cancelled"].includes(l.status)));

  async function load() {
    loading = true;
    error = "";
    try {
      [loans, waitlist, borrowing] = await Promise.all([myLoans(), myWaitlist(), myBorrowing()]);
    } catch (e) {
      error = errorMessage(e, "Could not load your loans.");
    } finally {
      loading = false;
    }
  }

  async function leave(entry: MyWaitlistEntry) {
    try {
      await leaveWaitlist(entry.item_id);
      waitlist = waitlist.filter((w) => w.id !== entry.id);
    } catch (e) {
      actionError = errorMessage(e, "Could not leave the waitlist.");
    }
  }

  async function cancel(loan: MyLoan) {
    if (!confirm(`Cancel your request for ${loan.item_name ?? "this item"}?`)) return;
    cancelling = loan.id;
    actionError = "";
    try {
      const updated = await cancelLoan(loan.id);
      loans = loans.map((l) => (l.id === loan.id ? { ...l, status: updated.status } : l));
      borrowing = await myBorrowing();
    } catch (e) {
      actionError = errorMessage(e, "Could not cancel the request.");
    } finally {
      cancelling = null;
    }
  }

  $effect(() => {
    if (session.user) load();
  });
</script>

<svelte:head>
  <title>My loans · Tool library</title>
</svelte:head>

{#snippet loanRow(loan: MyLoan)}
  <li class="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
    <div class="space-y-0.5">
      <a href="/items/{loan.item_id}" class="font-medium hover:underline">
        {loan.item_name ?? `Item ${loan.item_id}`}
      </a>
      <p class="text-muted-foreground text-sm">
        {formatDate(loan.start_date)} to {formatDate(loan.due_date)}
        {#if daysLate(loan) > 0}
          · <span class="text-destructive">{daysLate(loan)} {daysLate(loan) === 1 ? "day" : "days"} late</span>
        {/if}
        {#if loan.returned_at}· returned {formatTimestamp(loan.returned_at)}{/if}
      </p>
      {#if loan.status === "rejected" && loan.rejection_reason}
        <p class="text-muted-foreground text-sm">Not approved: {loan.rejection_reason}</p>
      {/if}
    </div>
    <div class="flex items-center gap-2">
      <Badge variant={loanVariant(loan)}>{loanLabel(loan)}</Badge>
      {#if loan.status === "requested"}
        <Button variant="ghost" size="sm" disabled={cancelling === loan.id} onclick={() => cancel(loan)}>
          {cancelling === loan.id ? "Cancelling..." : "Cancel"}
        </Button>
      {/if}
    </div>
  </li>
{/snippet}

<main class="mx-auto max-w-3xl space-y-8 p-8">
  <h1 class="text-3xl font-semibold tracking-tight">My loans</h1>

  {#if !session.ready}
    <p class="text-muted-foreground text-sm">Loading...</p>
  {:else if !session.user}
    <div class="space-y-3">
      <p class="text-muted-foreground">Sign in to see what you have borrowed.</p>
      <Button href="/login?next=/me/loans">Sign in</Button>
    </div>
  {:else if error}
    <p class="text-destructive text-sm">{error}</p>
  {:else if loading}
    <p class="text-muted-foreground text-sm">Loading...</p>
  {:else}
    {#if actionError}<p class="text-destructive text-sm">{actionError}</p>{/if}
    {#if borrowing}<BorrowingNotice status={borrowing} />{/if}
    <section class="space-y-2">
      <div class="flex items-baseline justify-between gap-3">
        <h2 class="text-lg font-medium">Current</h2>
        {#if borrowing}
          <span class="text-muted-foreground text-sm">{borrowing.open_loans} of {borrowing.limit} open</span>
        {/if}
      </div>
      {#if current.length === 0}
        <p class="text-muted-foreground text-sm">
          Nothing borrowed or requested. <a href="/" class="underline">Browse the catalog.</a>
        </p>
      {:else}
        <ul class="divide-y rounded-lg border">
          {#each current as loan (loan.id)}{@render loanRow(loan)}{/each}
        </ul>
      {/if}
    </section>

    <section class="space-y-2">
      <h2 class="text-lg font-medium">Waitlist</h2>
      {#if waitlist.length === 0}
        <p class="text-muted-foreground text-sm">You are not waiting on any tools.</p>
      {:else}
        <ul class="divide-y rounded-lg border">
          {#each waitlist as entry (entry.id)}
            {@const held = holdUntil(entry.notified_at)}
            <li class="flex items-center justify-between gap-3 px-4 py-3">
              <div class="space-y-0.5">
                <a href="/items/{entry.item_id}" class="font-medium hover:underline">
                  {entry.item_name ?? `Item ${entry.item_id}`}
                </a>
                <p class="text-muted-foreground text-sm">
                  {#if held}
                    Held for you until {held}. <a href="/items/{entry.item_id}" class="underline">Request it</a>
                  {:else}
                    {inLine(entry.ahead)} · since {formatTimestamp(entry.created_at)}
                  {/if}
                </p>
              </div>
              <div class="flex items-center gap-2">
                {#if held}<Badge>your turn</Badge>{/if}
                <Button variant="ghost" size="sm" onclick={() => leave(entry)}>Leave</Button>
              </div>
            </li>
          {/each}
        </ul>
      {/if}
    </section>

    {#if past.length > 0}
      <section class="space-y-2">
        <h2 class="text-lg font-medium">Past</h2>
        <ul class="divide-y rounded-lg border">
          {#each past as loan (loan.id)}{@render loanRow(loan)}{/each}
        </ul>
      </section>
    {/if}
  {/if}
</main>
