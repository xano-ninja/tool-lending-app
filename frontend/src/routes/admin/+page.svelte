<script lang="ts">
  import { Badge } from "$lib/components/ui/badge/index.js";
  import { Button } from "$lib/components/ui/button/index.js";
  import { Checkbox } from "$lib/components/ui/checkbox/index.js";
  import { Input } from "$lib/components/ui/input/index.js";
  import { Label } from "$lib/components/ui/label/index.js";
  import { Textarea } from "$lib/components/ui/textarea/index.js";
  import {
    actOnLoan,
    extendLoan,
    listItems,
    listLoans,
    listMembers,
    rejectLoan,
    returnLoan,
    updateItem,
    type AdminLoan,
    type Item,
    type LoanAction,
    type Member,
  } from "$lib/api";
  import { addDays, errorMessage, formatDate, isOverdue, loanLabel, loanVariant, overdueEmail, today } from "$lib/format";
  import { session } from "$lib/session.svelte";
  import { clash } from "$lib/booking";

  let requested = $state<AdminLoan[]>([]);
  let approved = $state<AdminLoan[]>([]);
  let overdue = $state<AdminLoan[]>([]);
  let out = $state<AdminLoan[]>([]);
  let repair = $state<Item[]>([]);
  let members = $state<Member[]>([]);
  let error = $state("");
  let loading = $state(true);
  let extending = $state<number | null>(null);
  let newDue = $state("");
  let returning = $state<number | null>(null);
  let returnNote = $state("");
  let needsRepair = $state(false);
  let repairing = $state<number | null>(null);
  let repairNote = $state("");
  let rejecting = $state<number | null>(null);
  let rejectReason = $state("");

  const isAdmin = $derived(session.user?.role === "admin");
  const clashing = $derived(
    new Set(
      requested
        .filter((l) => {
          const others = [...requested, ...approved, ...out].filter((o) => o.item_id === l.item_id && o.id !== l.id);
          return clash(others, l.start_date, l.due_date) !== undefined;
        })
        .map((l) => l.id),
    ),
  );
  const extendClash = $derived.by(() => {
    const loan = out.find((l) => l.id === extending);
    if (!loan || !newDue) return undefined;
    const others = [...approved, ...out].filter((o) => o.item_id === loan.item_id && o.id !== loan.id);
    return clash(others, addDays(loan.due_date, 1), newDue);
  });
  const onTime = $derived(out.filter((l) => !overdue.some((o) => o.id === l.id)));

  async function load() {
    loading = true;
    error = "";
    try {
      [requested, approved, overdue, out, repair, members] = await Promise.all([
        listLoans({ status: "requested" }),
        listLoans({ status: "approved" }),
        listLoans({ status: "overdue" }),
        listLoans({ status: "out" }),
        listItems({ status: "in_repair" }),
        listMembers(),
      ]);
    } catch (e) {
      error = errorMessage(e, "Could not load the dashboard.");
    } finally {
      loading = false;
    }
  }

  function startRepaired(item: Item) {
    repairing = item.id;
    repairNote = "";
  }

  async function markAvailable(item: Item) {
    error = "";
    try {
      await updateItem(item.id, { status: "available", note: repairNote.trim() || undefined });
      repairing = null;
      await load();
    } catch (e) {
      error = errorMessage(e, "Could not update the item.");
    }
  }

  async function act(loan: AdminLoan, action: LoanAction) {
    error = "";
    try {
      await actOnLoan(loan.id, action);
      await load();
    } catch (e) {
      error = errorMessage(e, "Could not update the loan.");
    }
  }

  function startReject(loan: AdminLoan) {
    rejecting = loan.id;
    rejectReason = "";
  }

  async function decline(loan: AdminLoan) {
    error = "";
    try {
      await rejectLoan(loan.id, { reason: rejectReason.trim() || undefined });
      rejecting = null;
      await load();
    } catch (e) {
      error = errorMessage(e, "Could not reject the request.");
    }
  }

  function formOpen(loan: AdminLoan, action: LoanAction) {
    return (action === "return" && returning === loan.id) || (action === "reject" && rejecting === loan.id);
  }

  function start(loan: AdminLoan, action: LoanAction) {
    if (action === "return") startReturn(loan);
    else if (action === "reject") startReject(loan);
    else act(loan, action);
  }

  function startReturn(loan: AdminLoan) {
    extending = null;
    returning = loan.id;
    returnNote = "";
    needsRepair = false;
  }

  async function checkIn(loan: AdminLoan) {
    error = "";
    try {
      await returnLoan(loan.id, { note: returnNote.trim() || undefined, needs_repair: needsRepair });
      returning = null;
      await load();
    } catch (e) {
      error = errorMessage(e, "Could not return the loan.");
    }
  }

  function earliestDue(loan: AdminLoan) {
    const next = addDays(loan.due_date, 1);
    return next > today() ? next : today();
  }

  function startExtend(loan: AdminLoan) {
    returning = null;
    extending = loan.id;
    newDue = addDays(earliestDue(loan), 6);
  }

  async function extend(loan: AdminLoan) {
    error = "";
    try {
      await extendLoan(loan.id, { due_date: newDue });
      extending = null;
      await load();
    } catch (e) {
      error = errorMessage(e, "Could not extend the loan.");
    }
  }

  $effect(() => {
    if (isAdmin) load();
  });
</script>

<svelte:head>
  <title>Admin · Tool library</title>
</svelte:head>

{#snippet loanRow(loan: AdminLoan, actions: { label: string; action: LoanAction; variant?: "outline" }[], extendable: boolean)}
  <li class="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
    <div class="space-y-0.5">
      <a href="/items/{loan.item_id}" class="font-medium hover:underline">
        {loan.item_name ?? `Item ${loan.item_id}`}
      </a>
      <p class="text-muted-foreground text-sm">
        <a href="/admin/members/{loan.user_id}" class="hover:underline">
          {loan.user_name ?? `User ${loan.user_id}`}
        </a>
        · {formatDate(loan.start_date)} to {formatDate(loan.due_date)}
      </p>
      {#if isOverdue(loan)}
        <p class="text-muted-foreground text-sm">{overdueEmail(loan)}</p>
      {/if}
    </div>
    <div class="flex items-center gap-2">
      {#if loan.suspension_id}<Badge variant="destructive">Suspended</Badge>{/if}
      {#if clashing.has(loan.id)}<Badge variant="destructive">Clashes</Badge>{/if}
      <Badge variant={loanVariant(loan)}>{loanLabel(loan)}</Badge>
      {#each actions.filter((a) => !formOpen(loan, a.action)) as a (a.action)}
        <Button size="sm" variant={a.variant ?? "default"} onclick={() => start(loan, a.action)}>
          {a.label}
        </Button>
      {/each}
      {#if extendable && extending !== loan.id && returning !== loan.id}
        <Button size="sm" variant="outline" onclick={() => startExtend(loan)}>Extend</Button>
      {/if}
    </div>
    {#if extending === loan.id}
      <form
        class="flex w-full flex-wrap items-center justify-end gap-2"
        onsubmit={(e) => {
          e.preventDefault();
          extend(loan);
        }}
      >
        <label for="due-{loan.id}" class="text-muted-foreground text-sm">New due date</label>
        <Input id="due-{loan.id}" type="date" class="w-auto" min={earliestDue(loan)} bind:value={newDue} required />
        {#if extendClash}
          <span class="text-destructive text-sm">
            Booked from {formatDate(extendClash.start_date)}
          </span>
        {/if}
        <Button size="sm" type="submit" disabled={!!extendClash}>Save</Button>
        <Button size="sm" variant="ghost" onclick={() => (extending = null)}>Cancel</Button>
      </form>
    {/if}
    {#if rejecting === loan.id}
      <form
        class="flex w-full flex-wrap items-center justify-end gap-2"
        onsubmit={(e) => {
          e.preventDefault();
          decline(loan);
        }}
      >
        <label for="reason-{loan.id}" class="sr-only">Reason</label>
        <Input
          id="reason-{loan.id}"
          class="min-w-48 flex-1"
          placeholder="Reason, optional, emailed to the member"
          bind:value={rejectReason}
        />
        <Button size="sm" variant="destructive" type="submit">Reject</Button>
        <Button size="sm" variant="ghost" onclick={() => (rejecting = null)}>Cancel</Button>
      </form>
    {/if}
    {#if returning === loan.id}
      <form
        class="w-full space-y-3"
        onsubmit={(e) => {
          e.preventDefault();
          checkIn(loan);
        }}
      >
        <div class="space-y-1.5">
          <Label for="note-{loan.id}">Condition note</Label>
          <Textarea
            id="note-{loan.id}"
            rows={2}
            placeholder="Optional, shown on the item page"
            bind:value={returnNote}
          />
        </div>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <Checkbox id="repair-{loan.id}" bind:checked={needsRepair} />
            <Label for="repair-{loan.id}">Needs repair</Label>
          </div>
          <div class="flex items-center gap-2">
            <Button size="sm" type="submit">{needsRepair ? "Return to repair" : "Return"}</Button>
            <Button size="sm" variant="ghost" onclick={() => (returning = null)}>Cancel</Button>
          </div>
        </div>
      </form>
    {/if}
  </li>
{/snippet}

{#snippet section(title: string, loans: AdminLoan[], empty: string, actions: { label: string; action: LoanAction; variant?: "outline" }[], extendable = false)}
  <section class="space-y-2">
    <h2 class="text-lg font-medium">{title}</h2>
    {#if loans.length === 0}
      <p class="text-muted-foreground text-sm">{empty}</p>
    {:else}
      <ul class="divide-y rounded-lg border">
        {#each loans as loan (loan.id)}{@render loanRow(loan, actions, extendable)}{/each}
      </ul>
    {/if}
  </section>
{/snippet}

<main class="mx-auto max-w-4xl space-y-8 p-8">
  <div class="flex items-center justify-between gap-3">
    <h1 class="text-3xl font-semibold tracking-tight">Admin</h1>
    {#if isAdmin}
      <Button href="/admin/items/new">Add item</Button>
    {/if}
  </div>

  {#if !session.ready}
    <p class="text-muted-foreground text-sm">Loading...</p>
  {:else if !session.user}
    <Button href="/login?next=/admin">Sign in</Button>
  {:else if !isAdmin}
    <p class="text-muted-foreground">This page is for admins.</p>
  {:else}
    {#if error}
      <p class="text-destructive text-sm">{error}</p>
    {/if}
    {#if loading}
      <p class="text-muted-foreground text-sm">Loading...</p>
    {:else}
      {@render section("Pending requests", requested, "No requests waiting.", [
        { label: "Approve", action: "approve" },
        { label: "Reject", action: "reject", variant: "outline" },
      ])}
      {@render section("Ready for checkout", approved, "Nothing approved and waiting.", [
        { label: "Check out", action: "checkout" },
      ])}
      {@render section("Overdue", overdue, "Nothing overdue.", [
        { label: "Mark returned", action: "return" },
      ], true)}
      {@render section("On loan", onTime, "Nothing on loan.", [
        { label: "Mark returned", action: "return", variant: "outline" },
      ], true)}

      <section class="space-y-2">
        <h2 class="text-lg font-medium">In repair</h2>
        {#if repair.length === 0}
          <p class="text-muted-foreground text-sm">Nothing in repair.</p>
        {:else}
          <ul class="divide-y rounded-lg border">
            {#each repair as item (item.id)}
              <li class="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <a href="/items/{item.id}" class="font-medium hover:underline">{item.name}</a>
                <div class="flex gap-2">
                  {#if repairing !== item.id}
                    <Button size="sm" onclick={() => startRepaired(item)}>Mark available</Button>
                  {/if}
                  <Button href="/admin/items/{item.id}" variant="outline" size="sm">Edit</Button>
                </div>
                {#if repairing === item.id}
                  <form
                    class="w-full space-y-3"
                    onsubmit={(e) => {
                      e.preventDefault();
                      markAvailable(item);
                    }}
                  >
                    <div class="space-y-1.5">
                      <Label for="repair-note-{item.id}">Repair note</Label>
                      <Textarea
                        id="repair-note-{item.id}"
                        rows={2}
                        placeholder="Optional, shown on the item page"
                        bind:value={repairNote}
                      />
                    </div>
                    <div class="flex items-center justify-end gap-2">
                      <Button size="sm" type="submit">Back on the shelf</Button>
                      <Button size="sm" variant="ghost" onclick={() => (repairing = null)}>Cancel</Button>
                    </div>
                  </form>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}
      </section>
      <section class="space-y-2">
        <h2 class="text-lg font-medium">Members</h2>
        {#if members.length === 0}
          <p class="text-muted-foreground text-sm">No members yet.</p>
        {:else}
          <ul class="divide-y rounded-lg border">
            {#each members as member (member.id)}
              <li class="flex items-center justify-between gap-3 px-4 py-3">
                <a href="/admin/members/{member.id}" class="font-medium hover:underline">{member.name}</a>
                <span class="text-muted-foreground text-sm">{member.email}</span>
                {#if member.suspension_id}<Badge variant="destructive">Suspended</Badge>{/if}
              </li>
            {/each}
          </ul>
        {/if}
      </section>
    {/if}
  {/if}
</main>
