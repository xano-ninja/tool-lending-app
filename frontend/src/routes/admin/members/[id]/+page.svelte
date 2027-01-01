<script lang="ts">
  import { page } from "$app/state";

  import { Badge } from "$lib/components/ui/badge/index.js";
  import { Button } from "$lib/components/ui/button/index.js";
  import { Input } from "$lib/components/ui/input/index.js";
  import { Label } from "$lib/components/ui/label/index.js";
  import { liftSuspension, memberLoans, removeWaitlistEntry, suspendMember, type MemberLoans } from "$lib/api";
  import {
    errorMessage,
    formatDate,
    formatTimestamp,
    holdUntil,
    inLine,
    isOverdue,
    loanLabel,
    loanVariant,
    overdueEmail,
    suspendedUntil,
  } from "$lib/format";
  import { session } from "$lib/session.svelte";

  type MemberLoan = MemberLoans["loans"][number];

  const id = $derived(Number(page.params.id));
  const isAdmin = $derived(session.user?.role === "admin");

  let data = $state<MemberLoans | null>(null);
  let error = $state("");

  const loans = $derived(data?.loans ?? []);
  const current = $derived(
    loans
      .filter((l) => l.status === "requested" || l.status === "approved" || l.status === "out")
      .sort((a, b) => Number(isOverdue(b)) - Number(isOverdue(a))),
  );
  const past = $derived(loans.filter((l) => ["returned", "rejected", "cancelled"].includes(l.status)));
  const late = $derived(loans.filter((l) => l.overdue).length);
  const waitlist = $derived(data?.waitlist ?? []);
  const borrowing = $derived(data?.borrowing ?? null);
  const suspensions = $derived(data?.suspensions ?? []);

  let reason = $state("");
  let days = $state<number | null>(null);
  let suspendError = $state("");
  let busy = $state(false);
  let notice = $state("");

  async function suspend(event: SubmitEvent) {
    event.preventDefault();
    busy = true;
    suspendError = "";
    notice = "";
    try {
      const res = await suspendMember(id, { reason, days: days || undefined });
      notice = res.emailed ? "Member suspended and emailed." : "Member suspended. The email could not be sent.";
      reason = "";
      days = null;
      data = await memberLoans(id);
    } catch (e) {
      suspendError = errorMessage(e, "Could not suspend this member.");
    } finally {
      busy = false;
    }
  }

  async function lift() {
    busy = true;
    suspendError = "";
    notice = "";
    try {
      const res = await liftSuspension(id);
      notice = res.emailed ? "Suspension lifted. The member was emailed." : "Suspension lifted. The email could not be sent.";
      data = await memberLoans(id);
    } catch (e) {
      suspendError = errorMessage(e, "Could not lift the suspension.");
    } finally {
      busy = false;
    }
  }

  async function remove(entryId: number) {
    try {
      await removeWaitlistEntry(entryId);
      data = await memberLoans(id);
    } catch (e) {
      error = errorMessage(e, "Could not remove this entry.");
    }
  }

  $effect(() => {
    if (!isAdmin || !Number.isInteger(id)) return;
    memberLoans(id)
      .then((d) => (data = d))
      .catch((e) => (error = errorMessage(e, "Could not load this member.")));
  });
</script>

<svelte:head>
  <title>{data?.member.name ?? "Member"} · Tool library</title>
</svelte:head>

{#snippet loanRow(loan: MemberLoan)}
  <li class="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
    <div class="space-y-0.5">
      <a href="/items/{loan.item_id}" class="font-medium hover:underline">
        {loan.item_name ?? `Item ${loan.item_id}`}
      </a>
      <p class="text-muted-foreground text-sm">
        {formatDate(loan.start_date)} to {formatDate(loan.due_date)}
        {#if loan.returned_at}· returned {formatTimestamp(loan.returned_at)}{/if}
      </p>
      {#if isOverdue(loan) || loan.overdue_notified_at}
        <p class="text-muted-foreground text-sm">{overdueEmail(loan)}</p>
      {/if}
      {#if loan.status === "rejected" && loan.rejection_reason}
        <p class="text-muted-foreground text-sm">Not approved: {loan.rejection_reason}</p>
      {/if}
    </div>
    <Badge variant={loanVariant(loan)}>{loanLabel(loan)}</Badge>
  </li>
{/snippet}

<main class="mx-auto max-w-3xl space-y-8 p-8">
  {#if !session.ready}
    <p class="text-muted-foreground text-sm">Loading...</p>
  {:else if !isAdmin}
    <p class="text-muted-foreground">This page is for admins.</p>
    {#if !session.user}<Button href="/login?next=/admin/members/{id}">Sign in</Button>{/if}
  {:else if error}
    <p class="text-destructive text-sm">{error}</p>
  {:else if !data}
    <p class="text-muted-foreground text-sm">Loading...</p>
  {:else}
    <div class="space-y-1">
      <div class="flex items-center gap-3">
        <h1 class="text-3xl font-semibold tracking-tight">{data.member.name}</h1>
        <Badge variant="outline">{data.member.role}</Badge>
      </div>
      <p class="text-muted-foreground text-sm">
        {data.member.email} · member since {formatTimestamp(data.member.created_at)}
      </p>
      <p class="text-muted-foreground text-sm">
        {loans.length} {loans.length === 1 ? "loan" : "loans"}, {late} late
        {#if borrowing}· {borrowing.open_loans} of {borrowing.limit} open{/if}
      </p>
    </div>

    <section class="space-y-2">
      <h2 class="text-lg font-medium">Borrowing</h2>
      {#if borrowing?.suspension}
        <div class="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3">
          <p class="text-sm">
            <Badge variant="destructive">suspended</Badge>
            {suspendedUntil(borrowing.suspension)}: {borrowing.suspension.reason}
          </p>
          <Button variant="outline" size="sm" disabled={busy} onclick={lift}>Lift suspension</Button>
        </div>
      {:else}
        {#if borrowing && borrowing.overdue_loans > 0}
          <p class="text-destructive text-sm">
            Cannot borrow until {borrowing.overdue_loans === 1 ? "an overdue loan is" : "overdue loans are"} returned.
          </p>
        {/if}
        <form class="flex flex-wrap items-end gap-2" onsubmit={suspend}>
          <div class="min-w-48 flex-1 space-y-1">
            <Label for="reason">Reason</Label>
            <Input id="reason" bind:value={reason} placeholder="Returned the saw damaged" required />
          </div>
          <div class="w-28 space-y-1">
            <Label for="days">Days</Label>
            <Input id="days" type="number" min="1" bind:value={days} placeholder="Until lifted" />
          </div>
          <Button type="submit" variant="destructive" disabled={busy || !reason.trim()}>Suspend</Button>
        </form>
      {/if}
      {#if notice}<p class="text-muted-foreground text-sm">{notice}</p>{/if}
      {#if suspendError}<p class="text-destructive text-sm">{suspendError}</p>{/if}
      {#if suspensions.length > 0}
        <ul class="divide-y rounded-lg border text-sm">
          {#each suspensions as s (s.id)}
            <li class="flex flex-wrap items-center justify-between gap-3 px-4 py-2">
              <span>{s.reason}</span>
              <span class="text-muted-foreground">
                {formatTimestamp(s.created_at)}
                {#if s.lifted_at}· lifted {formatTimestamp(s.lifted_at)}
                {:else if s.ends_at}· until {formatTimestamp(s.ends_at)}
                {:else}· until lifted{/if}
              </span>
            </li>
          {/each}
        </ul>
      {/if}
    </section>

    <section class="space-y-2">
      <h2 class="text-lg font-medium">Current</h2>
      {#if current.length === 0}
        <p class="text-muted-foreground text-sm">Nothing borrowed or requested.</p>
      {:else}
        <ul class="divide-y rounded-lg border">
          {#each current as loan (loan.id)}{@render loanRow(loan)}{/each}
        </ul>
      {/if}
    </section>

    <section class="space-y-2">
      <h2 class="text-lg font-medium">Waitlist</h2>
      {#if waitlist.length === 0}
        <p class="text-muted-foreground text-sm">Not waiting on any tools.</p>
      {:else}
        <ul class="divide-y rounded-lg border">
          {#each waitlist as entry (entry.id)}
            {@const held = holdUntil(entry.notified_at)}
            <li class="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div class="space-y-0.5">
                <a href="/admin/items/{entry.item_id}" class="font-medium hover:underline">
                  {entry.item_name ?? `Item ${entry.item_id}`}
                </a>
                <p class="text-muted-foreground text-sm">
                  {inLine(entry.ahead)} · since {formatTimestamp(entry.created_at)}
                </p>
              </div>
              <div class="flex items-center gap-2">
                {#if held}<Badge variant="secondary">held until {held}</Badge>{/if}
                <Button variant="ghost" size="sm" onclick={() => remove(entry.id)}>Remove</Button>
              </div>
            </li>
          {/each}
        </ul>
      {/if}
    </section>

    <section class="space-y-2">
      <h2 class="text-lg font-medium">History</h2>
      {#if past.length === 0}
        <p class="text-muted-foreground text-sm">No past loans.</p>
      {:else}
        <ul class="divide-y rounded-lg border">
          {#each past as loan (loan.id)}{@render loanRow(loan)}{/each}
        </ul>
      {/if}
    </section>
  {/if}
</main>
