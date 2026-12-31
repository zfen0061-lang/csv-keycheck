"""Exercise the downloaded page in an offline Chromium browser, including real downloads.

Optional developer dependencies: playwright and openpyxl. This does not install a browser.
"""
from __future__ import annotations

import argparse
import io
import re
from pathlib import Path

from openpyxl import load_workbook
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def download(page, selector):
    with page.expect_download() as received:
        page.locator(selector).click()
    return received.value.path().read_bytes()


def inspect_page(browser, path, shots):
    errors, requests = [], []
    context = browser.new_context(
        offline=True, accept_downloads=True, locale="en-US", viewport={"width": 1320, "height": 885}
    )
    page = context.new_page()
    page.set_default_timeout(5000)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.on(
        "request",
        lambda req: requests.append(req.url) if req.url.startswith(("http:", "https:")) else None,
    )
    get = page.locator

    def width_ok():
        assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth")
        assert page.evaluate(
            "Array.from(document.querySelectorAll('dialog[open]')).every(d=>d.scrollWidth<=d.clientWidth+1)"
        )

    def settle():
        expect(get("#dashboard")).to_have_attribute("aria-busy", "false")
        expect(get("#status")).to_be_hidden()

    def opened():
        expect(get("#apply")).to_be_enabled()

    page.goto(path.as_uri() + "?lang=en&demo=join")
    expect(get("#big")).to_have_text("+6")
    settle()
    assert get("#before").inner_text() == "8"
    assert get("#after").inner_text() == "14"
    expect(get("#diagram")).to_contain_text("00123")
    expect(get("#list button")).to_have_count(4)
    if shots:
        shots.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=shots / "demo-en.png")
    get("#zh").click()
    expect(get("#exNote")).to_contain_text("零")
    if shots:
        page.screenshot(path=shots / "demo-zh.png")
    get("#viewPairs").click()
    expect(get(".pair-table tbody tr")).to_have_count(6)
    first = get(".pair-table tbody tr").first.locator("td")
    expect(first.nth(0)).to_contain_text("00123")
    expect(first.nth(1)).to_contain_text("123")
    expect(first.nth(0)).to_contain_text("第 2 行")
    extra = load_workbook(io.BytesIO(download(page, "#pairFile")))
    assert extra.sheetnames == ["Extra pairs"]
    assert extra.active.max_row == 7
    assert list(extra.active.values)[1] == ("2", "00123", "2", "123", "123")
    assert all(cell.data_type == "s" for row in extra.active for cell in row)
    extra.close()
    settle()
    width_ok()
    page.keyboard.press("Escape")
    get("#exDetail").click()
    expect(get("#modal tbody tr")).to_have_count(2)
    get('#modal [data-mode="sources"]').click()
    expect(get("#modal tbody tr")).to_have_count(4)
    expect(get("#modal tbody tr").first).to_contain_text("00123")
    page.keyboard.press("Escape")
    expect(get("#modal")).to_be_hidden()
    get("#js").click()
    expect(get("#big")).to_have_text("+5")
    settle()
    page.evaluate(
        """Object.defineProperty(navigator, 'clipboard', {
        value:{writeText:async t=>{window.demoCopy=t}},configurable:true})"""
    )
    get("#search").fill("not-for-sharing")
    get("#shareDemo").click()
    get("#copyExample").click()
    copied = page.evaluate("window.demoCopy")
    assert "13" in copied and "not-for-sharing" not in copied
    assert copied.endswith("https://zfen0061-lang.github.io/csv-keycheck/?lang=zh&demo=join&model=js")
    get("#copyExampleLink").click()
    assert page.evaluate("window.demoCopy") == copied.splitlines()[-1]
    get("#close").click()
    get("#search").fill("")
    page.evaluate("Object.defineProperty(navigator, 'clipboard', {value:undefined})")
    get("#viewPairs").click()
    expect(get(".pair-table tbody tr")).to_have_count(5)
    expect(get(".pair-table")).to_contain_text("99999999999999999")
    get("#close").click()
    get(".tabs [data-filter=duplicate]").click()
    expect(get("#list button")).to_have_count(1)
    expect(get("#list button")).to_contain_text("X-07")
    get("#search").fill("99")
    expect(get("#list button")).to_have_count(0)
    get("#search").fill("")
    get("#excel").click()
    expect(get("#big")).to_have_text("+6")
    settle()
    review = load_workbook(io.BytesIO(download(page, "#reviewFile")))
    assert review.sheetnames == ["Review"]
    assert review.active["C2"].value == "00123"
    assert review.active["F1"].value == "额外匹配行数"
    assert review.active.max_row == 17
    assert sum(int(r[5]) for r in review.active.values if r[0] == "A") == 6
    review.close()
    for width in (320, 375, 390, 620, 680, 820, 910, 1100, 1440):
        page.set_viewport_size({"width": width, "height": 900})
        for language in ["en", "zh"]:
            get("#" + language).click()
            expect(get("#exNote")).to_have_text(
                "开头的零被去掉了。" if language == "zh" else "Leading zeros disappear."
            )
            width_ok()
            get("#exNext").click()
            expect(get("#exPage")).to_have_text("2 / 4")
            width_ok()
            get("#exPrev").click()
            expect(get("#exPage")).to_have_text("1 / 4")
            if width in (320, 620, 910):
                get("#viewPairs").click()
                expect(get(".pair-table tbody tr")).to_have_count(6)
                width_ok()
                get("#close").click()
            get("#edit").click()
            opened()
            width_ok()
            get("#close").click()
            expect(get("#modal")).to_be_hidden()
    get("#en").click()
    get("#open").click()
    a = get('.draft[data-side="A"]')
    a.locator("textarea").fill("note;city,province\n001;A,B\n1;C,D")
    expect(a.locator(".preview")).to_contain_text("Several separators")
    expect(get("#apply")).to_be_disabled()
    a.locator(".delimiter").select_option(";")
    opened()
    a.locator(".delimiter").select_option("auto")
    a.locator("textarea").fill("note,id\na,001\nb,1")
    opened()
    a.locator(".key select").select_option("1")
    get("#apply").click()
    expect(get("#big")).to_have_text("−1")
    settle()
    expect(get("#shareDemo")).to_be_hidden()
    get("#edit").click()
    opened()
    a.locator("textarea").fill("note,id\na,001\nb,1\nc,2")
    opened()
    expect(a.locator(".key select")).to_have_value("1")
    a.locator("textarea").fill("id,note\n001,a\n1,b\n2,c")
    opened()
    expect(a.locator(".key select")).to_have_value("0")
    a.locator("textarea").fill("different,note\n001,a\n1,b")
    expect(a.locator(".preview")).to_contain_text("previous column changed")
    expect(get("#apply")).to_be_disabled()
    get("#close").click()

    get("#open").click()
    get('#content [data-mode="2"]').click()
    a.locator("input[type=file]").set_input_files(
        {
            "name": "private-list.csv",
            "mimeType": "text/csv",
            "buffer": "私有编号,private_column\n000725001,=1+1\n725001,上海\n".encode("gb18030"),
        }
    )
    expect(a.locator(".preview")).to_contain_text("GB18030")
    a.locator(".encoding").select_option("gb18030")
    b = get('.draft[data-side="B"]')
    b.locator("textarea").fill("note\tref\nprivate-person\t725001\n<img src=x>\t000725001")
    opened()
    b.locator(".key select").select_option("1")
    get("#apply").click()
    expect(get("#big")).to_have_text("+2")
    settle()
    get("#share").click()
    report = download(page, "#saveReport").decode()
    assert all(s not in report for s in ("private", "私有编号", "725001", "上海", "<img"))
    assert "Extra pairs · 2" in report
    get("#close").click()
    source = load_workbook(io.BytesIO(download(page, "#export")))
    assert source.sheetnames == ["File A", "File B"]
    assert source["File A"]["A2"].value == "000725001"
    assert source["File A"]["B2"].value == "=1+1"
    assert source["File A"]["B2"].data_type == "s"
    assert source["File A"]["B3"].value == "上海"
    assert source["File B"]["A3"].value == "<img src=x>"
    source.close()
    get("#clear").click()
    expect(get("#big")).to_have_text("+6")
    assert "725001" not in get("body").inner_text()
    get("#open").click()
    a.locator("textarea").fill('id\n"quoted')
    expect(a.locator(".preview")).to_contain_text("Unclosed")
    a.locator("textarea").fill('0001\n1\n=""')
    a.locator("input[type=checkbox]").uncheck()
    expect(a.locator(".preview")).to_contain_text("Unexpected")
    a.locator("textarea").fill("0001\n1\n=1+1\n<script>42</script>")
    opened()
    get("#apply").click()
    expect(get("#big")).to_have_text("−1")
    get(".tabs [data-filter=all]").click()
    expect(get("#list")).to_contain_text("<script>42</script>")
    assert get("script").count() == 1
    page.goto(path.as_uri() + "?lang=zh&demo=single&model=js")
    expect(get("#js")).to_have_attribute("aria-pressed", "true")
    expect(get("#headline")).to_have_text("不同编号减少")
    expect(get("#viewPairs")).to_be_hidden()
    get("#share").click()
    assert not re.search(r"多配|匹配的行对", get("#counts").inner_text())
    get("#close").click()

    # A store is part of a scoped ID. Never count a sale in another store.
    page.goto(path.as_uri() + "?lang=en&demo=stores")
    expect(get("#big")).to_have_text("+2")
    settle()
    expect(get("#totals")).to_have_text("1 original pair → 3 after conversion")
    page.set_viewport_size({"width":320, "height":800})
    get("#shareDemo").click()
    expect(get("#demoText a")).to_have_attribute(
        "href", "https://zfen0061-lang.github.io/csv-keycheck/?lang=en&demo=stores&model=excel"
    )
    page.evaluate("Object.defineProperty(navigator, 'clipboard', {value:undefined})")
    get("#copyExampleLink").click()
    assert page.evaluate("window.getSelection().toString()").strip().endswith("demo=stores&model=excel")
    width_ok()
    get("#close").click()
    page.set_viewport_size({"width": 1320, "height": 885})
    get("#viewPairs").click()
    expect(get(".pair-table tbody tr")).to_have_count(2)
    expect(get(".pair-table")).to_contain_text("Group · North")
    expect(get(".pair-table")).to_contain_text("Group · South")
    extra = load_workbook(io.BytesIO(download(page, "#pairFile")))
    assert [row[-1] for row in extra.active.values] == ["Group", "North", "South"]
    extra.close()
    get("#close").click()
    expect(get("#list button")).to_have_count(2)
    get("#search").fill("North")
    expect(get("#list button")).to_have_count(1)
    get("#list button").click()
    expect(get(".detail-lead")).to_contain_text("North")
    get('#modal [data-mode="sources"]').click()
    expect(get("#modal tbody tr")).to_have_count(2)
    assert [x.inner_text() for x in get("#modal tbody td:last-child").all()] == ["2", "2"]
    get("#close").click()
    get("#share").click()
    text = get("#counts").inner_text()
    assert "Exact-text groups" in text
    assert not any(v in text for v in ("North", "South", "branch", "store", "001"))
    get("#close").click()
    report = load_workbook(io.BytesIO(download(page, "#reviewFile")))
    rows = list(report.active.values)
    assert len(rows) == 6 and rows[0][-1] == "Group"
    assert [r[-1] for r in rows[1:]] == ["North", "South", "South", "North", "South"]
    assert sum(int(r[5]) for r in rows[1:] if r[0] == "A") == 2
    report.close()
    settle()
    get("#edit").click()
    opened()
    expect(get("#useScope")).to_be_checked()
    a.locator("select.scope").select_option("0")
    expect(get("#apply")).to_be_disabled()
    get("#useScope").uncheck()
    opened()
    get("#apply").click()
    expect(get("#big")).to_have_text("+3")
    settle()
    expect(get("#before")).to_have_text("3")
    expect(get("#after")).to_have_text("6")
    width_ok()

    # Dropping files on the dashboard should only stage a preview. Cancel
    # leaves the previous result in place, and three files never auto-truncate.
    def drop_files(names):
        files = page.evaluate_handle(
            """names => {
              const dt=new DataTransfer();
              names.forEach((name,i)=>dt.items.add(
                  new File([i?'ref\\n1':'key\\n001'],name,{type:'text/csv'})));
              return dt;
            }""", names
        )
        page.dispatch_event("body", "dragover", {"dataTransfer": files})
        expect(get("#dropHint")).to_be_visible()
        page.dispatch_event("body", "drop", {"dataTransfer": files})
        expect(get("#dropHint")).to_be_hidden()
        files.dispose()

    drop_files(["one.csv", "two.csv", "three.csv"])
    expect(get("#status")).to_contain_text("one or two files")
    expect(get("#modal")).to_be_hidden()
    drop_files(["one.csv"])
    opened()
    expect(get(".draft")).to_have_count(1)
    get("#close").click()
    expect(get("#big")).to_have_text("+3")
    drop_files(["one.csv", "two.csv"])
    opened()
    expect(a.locator(".selectedfile")).to_contain_text("one.csv")
    expect(b.locator(".selectedfile")).to_contain_text("two.csv")
    get("#apply").click()
    expect(get("#big")).to_have_text("+1")
    settle()
    expect(get("#shareDemo")).to_be_hidden()
    get("#open").click()
    a.locator("input[type=file]").set_input_files([
        {"name": "a.csv", "mimeType": "text/csv", "buffer": b"id\n1"},
        {"name": "b.csv", "mimeType": "text/csv", "buffer": b"id\n1"},
    ])
    opened()
    expect(get(".draft")).to_have_count(2)
    get("#apply").click()
    expect(get("#big")).to_have_text("0")
    expect(get("#viewPairs")).to_be_hidden()
    settle()

    # Direct seek on a narrow screen, including offsets larger than 32 bits.
    page.set_viewport_size({"width": 320, "height": 750})
    get("#open").click()
    get('#content [data-mode="2"]').click()
    for draft, key in [(a, b"01\n"), (b, b"1\n")]:
        draft.locator("input[type=file]").set_input_files(
            {"name": "large.csv", "mimeType": "text/csv", "buffer": b"id\n" + 100000 * key}
        )
    opened()
    get("#apply").click()
    expect(get("#big")).to_have_text("+10,000,000,000")
    settle()
    width_ok()
    get("#viewPairs").click()
    get("#pairLast").click()
    expect(get("#pairFile")).to_have_count(0)
    expect(get(".pair-actions")).to_contain_text("20,000")
    expect(get("#pairPage")).to_have_value("500000000")
    expect(get(".pair-table tbody tr").last.locator("small")).to_have_text(["Line 100,001", "Line 100,001"])
    width_ok()
    get("#pairPage").fill("2")
    get("#pairPage").press("Enter")
    expect(get(".pair-table tbody tr").first.locator("small")).to_have_text(["Line 2", "Line 22"])
    get("#close").click()
    context.close()
    assert not requests, requests
    assert not errors, errors
    print(
        "PASS offline browser · 9 widths · EN/中文 · both models · scoped and ordinary joins, XLSX, private reports · zero HTTP requests"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chrome", help="Path to a Chromium browser. Defaults to Playwright Chromium.")
    parser.add_argument("--shots", type=Path)
    parser.add_argument("--html", type=Path, default=ROOT / "docs/index.html")
    args = parser.parse_args()
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=args.chrome)
        print("Chromium", browser.version)
        inspect_page(browser, args.html.resolve(), args.shots)
        browser.close()
