# Time zones

`v2/lib/zone_tables.kon` is the time zone database that programs carry, release 2025b, packed by `tables.js`:

```powershell
node v2/zones/tables.js C:/path/to/zoneinfo 2025b
```

The folder holds zone files (TZif, RFC 9636) as `zic` makes them. These came with cctz, in `testdata/zoneinfo` beside a file
`version`; its `README.zoneinfo` says how they were made. The database is in the public domain. `--check` writes nothing and says
whether the tables are still what the script makes; `v2/absorb/test.js --only cctz` does that too, and then compares every zone with
what cctz reads from its file.

## A newer release

1. Get the zone files of the new release.
2. Run `tables.js` on them with the name of the release. It unpacks every zone again and compares it before it writes anything.
3. Put the new files where the suite reads them (`target/absorb/src/cctz/testdata`), and run it.

A program does not have to wait for that: `zone.read` takes a zone file it was given.

## How a zone is packed

230,820 bytes of 436 files become 52 KB of text, as much as gzip needs for them together. A number is written in base 90, with letters that
need no care inside a text of Kon. Rules and kinds of clocks are written once and pointed at. A change is the hours since the one before, mostly
two letters, and it goes back to the kind before the last unless it says otherwise. Neighbours often changed their clocks together,
so a run of changes that is already there is pointed at too. A name keeps the letters it shares with the one before it.
