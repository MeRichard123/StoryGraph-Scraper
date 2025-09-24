const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer');

function parseCliArgs(argv) {
  const args = { url: null, file: null, outDir: 'screenshots', json: null, wait: 0 };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--url' && argv[i + 1]) args.url = argv[++i];
    else if (arg === '--file' && argv[i + 1]) args.file = argv[++i];
    else if (arg === '--out' && argv[i + 1]) args.outDir = argv[++i];
    else if (arg === '--json' && argv[i + 1]) args.json = argv[++i];
    else if (arg === '--wait' && argv[i + 1]) args.wait = Number(argv[++i]) || 0;
  }
  return args;
}

function ensureDirectoryExists(targetDirectoryPath) {
  if (!fs.existsSync(targetDirectoryPath)) {
    fs.mkdirSync(targetDirectoryPath, { recursive: true });
  }
}

function makeSlug(input) {
  return String(input || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

async function extractBookDataFromPane(page, paneHandle) {
  const { title, author } = await paneHandle.evaluate((pane) => {
    function getText(selector) {
      const el = pane.querySelector(selector);
      return el ? el.textContent.trim() : null;
    }

    let foundTitle = null;
    const titleCandidates = [
      'h3 a[href^="/books/"]',
      'a[href^="/books/"]',
      'h3 a',
      'h3 span a',
    ];
    for (const sel of titleCandidates) {
      const text = getText(sel);
      if (text) {
        foundTitle = text;
        break;
      }
    }

    let foundAuthor = null;
    const authorCandidates = [
      'a[href^="/authors/"]',
      '.book-title-author-and-series a[href^="/authors/"]',
      'p a[href^="/authors/"]',
    ];
    for (const sel of authorCandidates) {
      const text = getText(sel);
      if (text) {
        foundAuthor = text;
        break;
      }
    }

    return { title: foundTitle, author: foundAuthor };
  });

  let coverScreenshotPath = null;
  const coverImageHandle = await paneHandle.$('.book-cover img, img');
  if (coverImageHandle) {
    const safeTitle = makeSlug(title || 'untitled');
    const safeAuthor = makeSlug(author || 'unknown');
    const fileName = `${safeTitle || 'untitled'}-${safeAuthor || 'unknown'}.png`;
    coverScreenshotPath = fileName;
    await coverImageHandle.screenshot({ path: path.join(global.__outDir, fileName) });
  }

  return { title, author, coverScreenshot: coverScreenshotPath };
}

async function run() {
  const args = parseCliArgs(process.argv);
  if (!args.url && !args.file) {
    console.error('Usage: node index.js --url <https://site> OR --file </abs/path/to/file.html> [--out <dir>] [--json <file>] [--wait <ms>]');
    process.exit(1);
  }

  const outputDirectory = path.isAbsolute(args.outDir)
    ? args.outDir
    : path.join(process.cwd(), args.outDir);
  ensureDirectoryExists(outputDirectory);
  global.__outDir = outputDirectory; // used inside extraction for screenshot path

  const browser = await puppeteer.launch({ headless: true });
  const page = await browser.newPage();

  try {
    if (args.url) {
      await page.goto(args.url, { waitUntil: 'networkidle0' });
    } else if (args.file) {
      const absoluteFilePath = path.isAbsolute(args.file)
        ? args.file
        : path.join(process.cwd(), args.file);
      const target = 'file://' + absoluteFilePath;
      await page.goto(target, { waitUntil: 'load' });
    }

    if (args.wait > 0) {
      await page.waitForTimeout(args.wait);
    }

    await page.waitForSelector('.book-pane, [id^="book_"]', { timeout: 10000 }).catch(() => {});

    const paneHandles = await page.$$('.book-pane, [id^="book_"]');
    const results = [];

    for (const paneHandle of paneHandles) {
      const data = await extractBookDataFromPane(page, paneHandle);
      if (data.title || data.author || data.coverScreenshot) {
        results.push(data);
      }
    }

    if (args.json) {
      const jsonPath = path.isAbsolute(args.json) ? args.json : path.join(process.cwd(), args.json);
      fs.writeFileSync(jsonPath, JSON.stringify(results, null, 2), 'utf-8');
      console.log(`Wrote JSON to: ${jsonPath}`);
    }

    console.log(JSON.stringify(results, null, 2));
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});


