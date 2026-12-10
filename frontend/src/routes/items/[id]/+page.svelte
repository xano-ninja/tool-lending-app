<script lang="ts">
  import { page } from "$app/state";
  import ArrowLeft from "@lucide/svelte/icons/arrow-left";

  import { Badge } from "$lib/components/ui/badge/index.js";
  import { Button } from "$lib/components/ui/button/index.js";
  import * as Card from "$lib/components/ui/card/index.js";
  import { Input } from "$lib/components/ui/input/index.js";
  import { Label } from "$lib/components/ui/label/index.js";
  import { Textarea } from "$lib/components/ui/textarea/index.js";
  import AvailabilityCalendar from "$lib/components/availability-calendar.svelte";
  import BorrowingNotice from "$lib/components/borrowing-notice.svelte";
  import ItemPhoto from "$lib/components/item-photo.svelte";
  import {
    addNote,
    getItem,
    joinWaitlist,
    leaveWaitlist,
    myBorrowing,
    myLoans,
    myWaitlist,
    requestLoan,
    type BorrowingStatus,
    type ItemDetail,
    type MyLoan,
    type MyWaitlistEntry,
  } from "$lib/api";
  import { clash, firstFree } from "$lib/booking";
  import {
    addDays,
    errorMessage,
    formatDate,
    formatTimestamp,
    holdUntil,
    inLine,
    isOverdue,
    loanLabel,
    loanVariant,
    today,
  } from "$lib/format";
  import { session } from "$lib/session.svelte";

  const OPEN = ["requested", "approved", "out"];

  const id = $derived(Number(page.params.id));

  let detail = $state<ItemDetail | null>(null);
  let error = $state("");
  let loading = $state(true);

  let myEntry = $state<MyWaitlistEntry | null>(null);
  const onWaitlist = $derived(myEntry !== null);
  const heldUntil = $derived(holdUntil(myEntry?.notified_at));
  let waitlistError = $state("");

  let startDate = $state(today());
  let dueDate = $state(addDays(today(), 7));
  let datesFor = 0;
  const clashing = $derived(detail ? clash(detail.booked, startDate, dueDate) : undefined);
  let requestError = $state("");
  let myLoan = $state<Pick<MyLoan, "id" | "status" | "start_date" | "due_date" | "overdue"> | null>(null);
  let borrowing = $state<BorrowingStatus | null>(null);
  const blocked = $derived(borrowing !== null && !borrowing.can_borrow);

  let note = $state("");
  let noteError = $state("");

  let busy = $state(false);

  async function load() {
    loading = true;
    error = "";
    try {
      detail = await getItem(id);
      if (datesFor !== id) {
        datesFor = id;
        const free = firstFree(detail.booked, today(), 8);
        if (free) {
          startDate = free;
          dueDate = addDays(free, 7);
        }
      }
    } catch (e) {
      detail = null;
      error = errorMessage(e, "Could not load this item.");
    } finally {
      loading = false;
    }
  }

  async function loadWaitlist() {
    try {
      myEntry = (await myWaitlist()).find((entry) => entry.item_id === id) ?? null;
    } catch {
      myEntry = null;
    }
  }

  $effect(() => {
    if (Number.isInteger(id)) load();
  });

  async function loadMyLoan() {
    try {
      myLoan = (await myLoans()).find((l) => l.item_id === id && OPEN.includes(l.status)) ?? null;
    } catch {
      myLoan = null;
    }
  }

  async function loadBorrowing() {
    try {
      borrowing = await myBorrowing();
    } catch {
      borrowing = null;
    }
  }

  $effect(() => {
    if (session.user && Number.isInteger(id)) {
      loadWaitlist();
      loadMyLoan();
      loadBorrowing();
    }
  });

  async function submitRequest(event: SubmitEvent) {
    event.preventDefault();
    busy = true;
    requestError = "";
    try {
      myLoan = await requestLoan({ item_id: id, start_date: startDate, due_date: dueDate });
      myEntry = null;
      loadBorrowing();
    } catch (e) {
      requestError = errorMessage(e, "Could not send the request.");
    } finally {
      busy = false;
    }
  }

  async function toggleWaitlist() {
    busy = true;
    waitlistError = "";
    try {
      if (onWaitlist) await leaveWaitlist(id);
      else await joinWaitlist(id);
      await Promise.all([load(), loadWaitlist()]);
    } catch (e) {
      waitlistError = errorMessage(e, "Could not update the waitlist.");
    } finally {
      busy = false;
    }
  }

  async function submitNote(event: SubmitEvent) {
    event.preventDefault();
    busy = true;
    noteError = "";
    try {
      const added = await addNote(id, { note });
      if (detail) detail.notes = [{ ...added, author: session.user?.name ?? null }, ...detail.notes];
      note = "";
    } catch (e) {
      noteError = errorMessage(e, "Could not save the note.");
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head>
  <title>{detail ? detail.item.name : "Item"} · Tool library</title>
</svelte:head>

<main class="mx-auto max-w-5xl space-y-6 p-8">
  <a href="/" class="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm">
    <ArrowLeft class="size-4" /> Catalog
  </a>

  {#if error}
    <p class="text-destructive text-sm">{error}</p>
  {:else if loading && !detail}
    <p class="text-muted-foreground text-sm">Loading...</p>
  {:else if detail}
    {@const { item, current_loan, booked, waitlist_count, notes, history } = detail}
    <header class="space-y-2">
      <div class="flex flex-wrap items-center gap-3">
        <h1 class="text-3xl font-semibold tracking-tight">{item.name}</h1>
        <Badge variant={item.status === "available" ? "default" : "secondary"}>
          {item.status.replace("_", " ")}
        </Badge>
      </div>
      <p class="text-muted-foreground">{item.category}</p>
      {#if item.description}<p>{item.description}</p>{/if}
    </header>

    <div class="grid gap-6 md:grid-cols-[2fr_1fr]">
      <div class="space-y-6">
        {#if item.photo}
          <ItemPhoto photo={item.photo} alt={item.name} class="max-h-80 w-full rounded-lg border" />
        {/if}

        <section class="space-y-2">
          <h2 class="text-lg font-medium">Loan history</h2>
          {#if history.length === 0}
            <p class="text-muted-foreground text-sm">Not borrowed yet.</p>
          {:else}
            <ul class="divide-y rounded-lg border text-sm">
              {#each history as loan (loan.id)}
                <li class="flex items-center justify-between gap-3 px-4 py-2">
                  <span>{formatDate(loan.start_date)} to {formatDate(loan.due_date)}</span>
                  <span class="text-muted-foreground flex items-center gap-2">
                    {#if loan.returned_at}returned {formatTimestamp(loan.returned_at)}{/if}
                    <Badge variant={loanVariant(loan)}>{loanLabel(loan)}</Badge>
                  </span>
                </li>
              {/each}
            </ul>
          {/if}
        </section>

        <section class="space-y-2">
          <h2 class="text-lg font-medium">Condition notes</h2>
          {#if session.user?.role === "admin"}
            <form class="space-y-2" onsubmit={submitNote}>
              <Label for="note" class="sr-only">New note</Label>
              <Textarea id="note" bind:value={note} placeholder="Blade replaced, cord taped..." required />
              {#if noteError}<p class="text-destructive text-sm">{noteError}</p>{/if}
              <Button type="submit" size="sm" disabled={busy || !note.trim()}>Add note</Button>
            </form>
          {/if}
          {#if notes.length === 0}
            <p class="text-muted-foreground text-sm">No notes.</p>
          {:else}
            <ul class="space-y-2 text-sm">
              {#each notes as n (n.id)}
                <li class="rounded-lg border px-4 py-2">
                  <p class="text-muted-foreground text-xs">
                    {formatTimestamp(n.created_at)}{#if n.author} · {n.author}{/if}
                  </p>
                  <p class="whitespace-pre-line">{n.note}</p>
                </li>
              {/each}
            </ul>
          {/if}
        </section>
      </div>

      <aside class="space-y-4">
        <Card.Root>
          <Card.Header>
            <Card.Title>Availability</Card.Title>
            <Card.Description>
              {#if current_loan}
                {current_loan.status === "out" ? "Out" : "Booked"} until {formatDate(current_loan.due_date)}
              {:else if item.status === "available"}
                On the shelf
              {:else}
                {item.status.replace("_", " ")}
              {/if}
              · {waitlist_count} waiting
            </Card.Description>
          </Card.Header>
          <Card.Content class="space-y-4">
            {#if item.status !== "retired"}
              <AvailabilityCalendar
                {booked}
                bind:start={startDate}
                bind:due={dueDate}
                selectable={!!session.user && !myLoan && !blocked}
              />
              {#if booked.length > 0}
                <ul class="space-y-1 text-sm">
                  {#each booked as b (b.id)}
                    <li class="flex items-center justify-between gap-2">
                      <span>
                        {formatDate(b.start_date)} to {isOverdue(b) ? "when returned" : formatDate(b.due_date)}
                      </span>
                      <Badge variant={loanVariant(b)}>{loanLabel(b)}</Badge>
                    </li>
                  {/each}
                </ul>
              {/if}
            {/if}

            {#if item.status === "retired"}
              <p class="text-muted-foreground text-sm">This item is retired and cannot be borrowed.</p>
            {:else if !session.user}
              <Button href="/login?next=/items/{id}" class="w-full">Sign in to borrow</Button>
            {:else if myLoan}
              <div class="space-y-1 text-sm">
                <div class="flex items-center justify-between gap-2">
                  <span class="font-medium">Your loan</span>
                  <Badge variant={loanVariant(myLoan)}>{loanLabel(myLoan)}</Badge>
                </div>
                <p class="text-muted-foreground">
                  {formatDate(myLoan.start_date)} to {formatDate(myLoan.due_date)}
                </p>
                {#if myLoan.status === "requested"}
                  <p>An admin will review your request.</p>
                {/if}
              </div>
              <Button href="/me/loans" variant="outline" class="w-full">My loans</Button>
            {:else if borrowing && blocked}
              <BorrowingNotice status={borrowing} />
              <Button href="/me/loans" variant="outline" class="w-full">My loans</Button>
            {:else}
              {#if heldUntil}
                <p class="bg-accent text-accent-foreground rounded-md px-3 py-2 text-sm">
                  Your turn: this item is held for you until {heldUntil}. Request it before then or it
                  goes to the next person waiting.
                </p>
              {/if}
              <form class="space-y-3" onsubmit={submitRequest}>
                <div class="space-y-2">
                  <Label for="start">From</Label>
                  <Input id="start" type="date" bind:value={startDate} min={today()} required />
                </div>
                <div class="space-y-2">
                  <Label for="due">Until</Label>
                  <Input id="due" type="date" bind:value={dueDate} min={startDate} required />
                </div>
                {#if clashing}
                  <p class="text-destructive text-sm">
                    Booked from {formatDate(clashing.start_date)} to
                    {isOverdue(clashing) ? "when it is returned" : formatDate(clashing.due_date)}. Pick other dates.
                  </p>
                {/if}
                {#if requestError}<p class="text-destructive text-sm">{requestError}</p>{/if}
                <Button type="submit" class="w-full" disabled={busy || !!clashing}>Request to borrow</Button>
              </form>
            {/if}

            {#if session.user && item.status !== "retired" && !myLoan}
              <Button variant="outline" class="w-full" disabled={busy} onclick={toggleWaitlist}>
                {onWaitlist ? "Leave waitlist" : "Join waitlist"}
              </Button>
              {#if myEntry && !heldUntil}
                <p class="text-muted-foreground text-sm">You are {inLine(myEntry.ahead)}.</p>
              {/if}
              {#if waitlistError}<p class="text-destructive text-sm">{waitlistError}</p>{/if}
            {/if}
          </Card.Content>
        </Card.Root>
      </aside>
    </div>
  {/if}
</main>
