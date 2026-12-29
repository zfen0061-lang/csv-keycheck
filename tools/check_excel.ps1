# Optional Windows integration check. Run from a trusted checkout with Node and Excel installed.
# Only a generated workbook and the two synthetic sample CSVs are opened, read-only.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$directory = Join-Path ([System.IO.Path]::GetTempPath()) ('keycheck-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -Path $directory -ItemType Directory
$path = Join-Path $directory 'fixture.xlsx'
$excel = $null
$workbooks = $null
$book = $null
$sheet = $null
$range = $null
$owned = $false
function Read-FixtureIds {
    param([object]$Books, [string]$Sample, [int]$Rows)
    $csvBook = $null
    $csvSheet = $null
    $column = $null
    try {
        $samplePath = (Resolve-Path -LiteralPath (Join-Path $root ('samples/' + $Sample + '.csv'))).Path
        $csvBook = $Books.Open($samplePath, 0, $true, 2)
        $csvSheet = $csvBook.Worksheets.Item(1)
        $column = $csvSheet.Range('A2:A' + ($Rows + 1))
        $cells = $column.Value2
        for ($j=1; $j -le $Rows; $j++) {
            $value = $cells.GetValue($j,1)
            if ($null -eq $value -or ($value -is [string] -and $value.Contains(','))) {
                throw 'Excel did not parse the example CSV with comma separators.'
            }
            # Compare numbers as stored doubles. Preserve literal text separately.
            if ($value -is [double]) {
                'number/' + $value.ToString('R',[Globalization.CultureInfo]::InvariantCulture)
            } else {
                'text/' + [string]$value
            }
        }
    } finally {
        if ($null -ne $csvBook) { $csvBook.Close($false) }
        foreach ($item in @($column, $csvSheet, $csvBook)) {
            if ($null -ne $item -and [Runtime.InteropServices.Marshal]::IsComObject($item)) {
                $null = [Runtime.InteropServices.Marshal]::FinalReleaseComObject($item)
            }
        }
    }
}
$expected = @('00123', '123', '1234567890123459', '9007199254740993',
    '99999999999999999', '=1+1', '+42', '-1', '@value', '2027-03-01',
    '_x0041_', '  007  ', ([string]([char]0x8ba2) + [char]0x5355))
Push-Location -LiteralPath $root
try {
    $payload = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($expected | ConvertTo-Json -Compress)))
    $program = @'
import {writeFileSync} from 'node:fs';
import {writeWorkbook,verifyWorkbook} from './src/workbook.mjs';
const values = JSON.parse(Buffer.from(process.argv[1],'base64').toString('utf8'));
const sheets = [{name:'File A', rows:[['ID'], ...values.map(v=>[v])]}];
const bytes = writeWorkbook(sheets);
verifyWorkbook(bytes, sheets);
writeFileSync(process.argv[2], bytes, {flag:'wx'});
'@
    & node --input-type=module -e $program $payload $path
    if ($LASTEXITCODE -ne 0) { throw 'Fixture creation failed.' }
    $excel = New-Object -ComObject Excel.Application
    $workbooks = $excel.Workbooks
    if ($excel.Visible -or $workbooks.Count -ne 0) { throw 'An isolated Excel session is required.' }
    $owned = $true
    $excel.DisplayAlerts = $false
    $excel.EnableEvents = $false
    $excel.AutomationSecurity = 3
    $book = $workbooks.Open($path, 0, $true)
    if (-not $book.ReadOnly) { throw 'Expected a read-only fixture.' }
    $sheet = $book.Worksheets.Item('File A')
    $range = $sheet.Range('A2:A' + (1 + $expected.Count))
    if ($range.HasFormula -ne $false) { throw 'Unexpected formula in a text column.' }
    if ($range.NumberFormat -ne '@') { throw 'Expected text formatting.' }
    $values = $range.Value2
    for ($i=0; $i -lt $expected.Count; $i++) {
        $actual = $values.GetValue(($i+1),1)
        if (($actual -isnot [string]) -or ($actual -cne $expected[$i])) {
            throw ('Text mismatch in A' + ($i+2) + ' [' + $actual + '] expected [' + $expected[$i] + ']')
        }
    }
    Write-Output ('PASS Excel ' + $excel.Version + ' build ' + $excel.Build + ', ' + $expected.Count + ' text values, zero formulas.')
    # Observational only. Existing Excel import settings may change this count.
    $orders = @(Read-FixtureIds $workbooks 'orders' 11)
    $shipments = @(Read-FixtureIds $workbooks 'shipments' 8)
    $pairCount = 0
    foreach ($order in $orders) {
        foreach ($shipment in $shipments) {
            if ($order -ceq $shipment) { $pairCount++ }
        }
    }
    Write-Output ('Observed CSV row pairs after opening the samples in this Excel installation: ' + $pairCount)
    Write-Output 'The exact-text baseline is 8. The 15-significant-digit simulation predicts 14.'
} finally {
    if ($null -ne $book) { $book.Close($false) }
    if ($owned) { $excel.Quit() }
    foreach ($obj in @($range, $sheet, $book, $workbooks, $excel)) {
        if ($null -ne $obj -and [Runtime.InteropServices.Marshal]::IsComObject($obj)) {
            $null = [Runtime.InteropServices.Marshal]::FinalReleaseComObject($obj)
        }
    }
    Pop-Location
    if (Test-Path -LiteralPath $path -PathType Leaf) { [System.IO.File]::Delete($path) }
    [System.IO.Directory]::Delete($directory, $false)
}
