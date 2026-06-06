import { expect, type Page, test } from '@playwright/test';
import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';

dotenv.config();

const accounts = {
  admin: {
    username: requiredEnv('ADMIN_USERNAME'),
    password: requiredEnv('ADMIN_PASSWORD'),
  },
  user: {
    username: requiredEnv('USER_USERNAME'),
    password: requiredEnv('USER_PASSWORD'),
  },
  supervisor: {
    username: requiredEnv('SUPERVISOR_USERNAME'),
    password: requiredEnv('SUPERVISOR_PASSWORD'),
  },
  dfp: {
    username: requiredEnv('DFP_USERNAME'),
    password: requiredEnv('DFP_PASSWORD'),
  },
};

const scrapDocumentNumber = requiredEnv('SCRAP_DOCUMENT_NUMBER');
const stateFilePath = path.resolve('test-state', 'scrap-order-state.json');

test.describe.serial('scrap order workflow', () => {
  test('01 creates an inventory asset', async ({ page }) => {
    const runId = Date.now();
    const assetName = `E2E测试资产${runId}`;

    await login(page, accounts.admin.username, accounts.admin.password);
    const assetCode = await createInventoryAsset(page, assetName);

    saveWorkflowState({ assetName, assetCode, stage: 'created' });
  });

  test('02 submits and approves the created asset acquisition', async ({ page }) => {
    const state = loadWorkflowState('created');

    await login(page, accounts.admin.username, accounts.admin.password);
    await acquireAssetForHrDepartment(page, state.assetCode);
    await login(page, accounts.user.username, accounts.user.password);
    await expectAssetAvailableForDisposal(page, state.assetCode);
    saveWorkflowState({ ...state, stage: 'acquisitionApproved' });
  });

  test('03 submits a scrap order for the acquired asset', async ({ page }) => {
    const state = loadWorkflowState('acquisitionApproved');

    await login(page, accounts.user.username, accounts.user.password);
    const disposalNumber = await createScrapOrderForAsset(page, state.assetCode);
    await expectStatus(page, '待部門審核');
    saveWorkflowState({ ...state, disposalNumber, stage: 'pendingSupervisorApproval' });
  });

  test('04 supervisor approves the scrap order', async ({ page }) => {
    const state = loadWorkflowState('pendingSupervisorApproval');
    expect(state.disposalNumber).toBeTruthy();

    await login(page, accounts.supervisor.username, accounts.supervisor.password);
    await openSubmittedScrapOrder(page, state.disposalNumber as string);
    await approveCurrentScrapOrder(page);
    await expectStatus(page, '部門已審核');
    saveWorkflowState({ ...state, stage: 'supervisorApproved' });
  });

  test.skip('continues DFP and final scrap approval after selectors are recorded', async ({ page }) => {
    const state = loadWorkflowState('supervisorApproved');

    await login(page, accounts.dfp.username, accounts.dfp.password);
    await clickByText(page, '文化局確認收件');
    await expectStatus(page, 'DFP審核中');
    await expect(page.getByRole('button', { name: '文化局審批' })).toHaveCount(0);

    const documentNumberInput = page.getByLabel('財政局報廢文書編號').or(page.getByPlaceholder('財政局報廢文書編號'));
    await expect(documentNumberInput).toBeEditable();
    await clickByText(page, '確認報廢');
    await expect(page.getByText('請填寫財政局報廢文書編號後再確認報廢。')).toBeVisible();
    await documentNumberInput.fill(scrapDocumentNumber);
    await clickByText(page, '確認報廢');
    await expectStatus(page, '已報廢');
  });
});

async function login(page: Page, username: string, password: string) {
  await page.goto('/Login?ReturnUrl=%2F');
  await page.getByRole('textbox', { name: '用戶名' }).fill(username);
  await page.getByRole('textbox', { name: '密碼' }).fill(password);
  await page.getByRole('button', { name: '登入' }).click();
  await page.waitForLoadState('networkidle');
}

async function createInventoryAsset(page: Page, assetName: string) {
  await openFixedAssetMenuItem(page, '資產清單');
  await page.getByRole('button', { name: 'add_circle_outline 新增' }).click();

  await page.locator('input[placeholder=" "]:not([disabled])').first().fill(assetName);
  await selectRadzenDropdownOption(page, 0, '清單');
  await selectRadzenDropdownOption(page, 1, '13657');
  await selectRadzenDropdownOption(page, 2, '1365');
  await selectRadzenDropdownOption(page, 3, '2');
  await selectRadzenDropdownOption(page, 4, 'asdfghjkl');
  await page.getByRole('tab', { name: '取得' }).click();
  await page.locator('#AcquireValue').fill('1200');
  await page.locator('#AcquireYear').fill('2025');
  await page.getByRole('button', { name: 'save 保存' }).click();
  await page.waitForLoadState('networkidle');
  return findAssetCodeByName(page, assetName);
}

async function acquireAssetForHrDepartment(page: Page, assetCode: string) {
  await page.goto('/Acquire/add');
  await page.getByRole('button', { name: 'save 保存' }).click();
  await page.waitForLoadState('networkidle');

  const detailAddButton = page.locator('button').filter({ hasText: 'add_circle' }).last();
  await detailAddButton.click();
  await page.waitForTimeout(500);

  const dialog = page.getByRole('dialog', { name: '添加明細' }).last();
  await expect(dialog).toBeVisible();
  await dialog.locator('.rz-dropdown').first().click();

  const searchBox = visibleSearchBox(page);
  await expect(searchBox).toBeVisible();
  await searchBox.fill(assetCode);
  await page.getByRole('button', { name: 'search' }).click();
  await clickLookupRowByCode(page, assetCode);
  await expect(dialog.getByText(assetCode)).toBeVisible();
  await page.waitForTimeout(2000);
  await dialog.getByRole('button', { name: 'save 保存' }).click();

  await expect(dialog).toBeHidden();
  await expect(page.getByRole('row').filter({ hasText: assetCode })).toBeVisible();
  await page.getByRole('button', { name: 'save 保存' }).click();
  await page.waitForLoadState('networkidle');

  const submitButton = page.getByRole('button', { name: '提交' });
  await expect(submitButton).toBeEnabled();
  await submitButton.click();
  await confirmAction(page);
  await page.waitForLoadState('networkidle');

  const approveButton = page.getByRole('button', { name: '審批' });
  await expect(approveButton).toBeVisible();
  await approveButton.click();
  await confirmAction(page);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(2000);
  await expect(approveButton).toBeHidden();
}

async function createScrapOrderForAsset(page: Page, assetCode: string) {
  await page.goto('/Disposal/add');
  await page.waitForLoadState('networkidle');

  await page.getByRole('button', { name: 'add_circle', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '添加明細' }).last();
  await expect(dialog).toBeVisible();
  await dialog.locator('.rz-dropdown').first().click();

  const searchBox = visibleSearchBox(page);
  await expect(searchBox).toBeVisible();
  await searchBox.fill(assetCode);
  await page.getByRole('button', { name: 'search' }).click();
  await clickLookupRowByCode(page, assetCode);
  await expect(dialog.getByText(assetCode)).toBeVisible();
  await page.waitForTimeout(2000);

  await dialog.locator('input[placeholder=" "]:not([disabled])').first().fill('test');
  await dialog.getByRole('button', { name: 'save 保存' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('row').filter({ hasText: assetCode })).toBeVisible();

  await page.getByRole('button', { name: 'save 保存' }).click();
  await page.waitForLoadState('networkidle');

  const submitButton = page.getByRole('button', { name: 'send 提交' });
  await expect(submitButton).toBeEnabled();
  await submitButton.click();
  await confirmAction(page);
  await page.waitForLoadState('networkidle');
  return readDisposalNumber(page);
}

async function openSubmittedScrapOrder(page: Page, disposalNumber: string) {
  await openFixedAssetMenuItem(page, '資產報廢');
  await page.waitForTimeout(1000);
  await closeQueryDialogs(page);

  const searchBox = visibleSearchBox(page);
  await expect(searchBox).toBeVisible();
  await searchBox.fill(disposalNumber);
  await page.getByRole('button', { name: 'search', exact: true }).click();

  const row = page.getByRole('row').filter({ hasText: disposalNumber }).first();
  await expect(row).toBeVisible();
  await closeQueryDialogs(page);
  await row.getByRole('button', { name: 'edit' }).click();
  await page.waitForLoadState('networkidle');
}

async function closeQueryDialogs(page: Page) {
  while (await page.locator('[role="dialog"]:visible').filter({ hasText: '查詢' }).count()) {
    const dialog = page.locator('[role="dialog"]:visible').filter({ hasText: '查詢' }).last();
    await dialog.getByRole('button', { name: /close|關閉/ }).last().click();
    await expect(dialog).toBeHidden();
  }
}

async function readDisposalNumber(page: Page) {
  const value = await page.locator('input[disabled]').evaluateAll((inputs) => {
    const input = inputs
      .map((element) => element as HTMLInputElement)
      .find((element) => /^DIS\d+$/.test(element.value));
    return input?.value;
  });
  expect(value, 'Disposal number was not found after submitting the scrap order.').toBeTruthy();
  return value as string;
}

async function approveCurrentScrapOrder(page: Page) {
  const approveButton = page.getByRole('button', { name: /部門審核|審批/ }).first();
  await expect(approveButton).toBeVisible();
  await approveButton.click();
  await confirmAction(page);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(2000);
}

async function expectAssetAvailableForDisposal(page: Page, assetCode: string) {
  await page.goto('/Disposal/add');
  await page.waitForLoadState('networkidle');

  await page.getByRole('button', { name: 'add_circle', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '添加明細' }).last();
  await expect(dialog).toBeVisible();
  await dialog.locator('.rz-dropdown').first().click();

  const searchBox = visibleSearchBox(page);
  await expect(searchBox).toBeVisible();
  await searchBox.fill(assetCode);
  await page.getByRole('button', { name: 'search' }).click();

  await expect(lookupRowByCode(page, assetCode), `Asset ${assetCode} is not available for disposal after acquisition approval.`).toBeVisible();
  await page.keyboard.press('Escape');
  await dialog.getByRole('button', { name: 'close' }).click();
  await expect(dialog).toBeHidden();
}

async function expectStatus(page: Page, status: string) {
  await expect(page.locator(`input[value="${status}"], input:text("${status}")`).or(page.getByText(status, { exact: false })).first()).toBeVisible();
}

async function confirmAction(page: Page) {
  const confirmDialog = page.getByRole('dialog', { name: '確認' }).last();
  await expect(confirmDialog).toBeVisible();
  await confirmDialog.getByRole('button', { name: '確認' }).click();
}

function visibleSearchBox(page: Page) {
  return page
    .getByRole('textbox', { name: /^Search\s*\.{0,3}$/ })
    .or(page.locator('input[placeholder="Search..."]:visible'))
    .or(page.locator('input[placeholder="Search ..."]:visible'))
    .first();
}

function lookupRowByCode(page: Page, assetCode: string) {
  return page.getByRole('row').filter({ hasText: assetCode }).first();
}

async function clickLookupRowByCode(page: Page, assetCode: string) {
  const row = lookupRowByCode(page, assetCode);
  await expect(row, `Asset ${assetCode} was not found in the lookup results.`).toBeVisible();
  await row.click();
}

async function findAssetCodeByName(page: Page, assetName: string) {
  await openFixedAssetMenuItem(page, '資產清單');

  const searchBox = visibleSearchBox(page);
  await expect(searchBox).toBeVisible();
  await searchBox.fill(assetName);
  await page.getByRole('button', { name: 'search' }).click();

  const row = page.getByRole('row').filter({ hasText: assetName }).first();
  await expect(row).toBeVisible();

  const assetCode = (await row.getByRole('cell').first().innerText()).trim();
  expect(assetCode).toMatch(/^\d+$/);
  return assetCode;
}

async function selectRadzenDropdownOption(page: Page, index: number, optionText: string) {
  await page.locator('.rz-dropdown').nth(index).click();
  const popupRow = page.locator('.rz-popup,.rz-dropdown-panel').getByRole('row', { name: new RegExp(optionText) }).first();
  if (await popupRow.count()) {
    await popupRow.click();
    return;
  }

  await page.locator('.rz-popup,.rz-dropdown-panel').getByText(optionText, { exact: true }).first().click();
}

async function openFixedAssetMenuItem(page: Page, itemName: string) {
  const routes: Record<string, string> = {
    資產清單: '/Asset',
    資產獲得: '/Acquire',
    資產報廢: '/Disposal',
  };

  const route = routes[itemName];
  if (route) {
    await page.goto(route);
    await page.waitForLoadState('networkidle');
    return;
  }

  const link = page
    .locator('a')
    .filter({ has: page.getByText(itemName, { exact: true }) })
    .first();

  await expect(link).toBeVisible();
  await link.click();
  await page.waitForLoadState('networkidle');
}

async function clickByText(page: Page, text: string | RegExp) {
  const button = page.getByRole('button', { name: text });
  if (await button.count()) {
    await button.first().click();
    return;
  }

  const link = page.getByRole('link', { name: text });
  if (await link.count()) {
    await link.first().click();
    return;
  }

  await page.getByText(text).first().click();
}

function requiredEnv(name: string) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

type WorkflowState = {
  assetName: string;
  assetCode: string;
  disposalNumber?: string;
  stage: 'created' | 'acquisitionApproved' | 'pendingSupervisorApproval' | 'supervisorApproved';
};

function saveWorkflowState(state: WorkflowState) {
  fs.mkdirSync(path.dirname(stateFilePath), { recursive: true });
  fs.writeFileSync(stateFilePath, JSON.stringify(state, null, 2));
}

function loadWorkflowState(expectedStage?: WorkflowState['stage']) {
  if (!fs.existsSync(stateFilePath)) {
    throw new Error(`Missing workflow state file: ${stateFilePath}. Run "01 creates an inventory asset" first.`);
  }

  const state = JSON.parse(fs.readFileSync(stateFilePath, 'utf-8')) as Partial<WorkflowState>;
  if (!state.assetName || !state.assetCode || !state.stage) {
    throw new Error(`Invalid workflow state file: ${stateFilePath}`);
  }

  if ((expectedStage === 'pendingSupervisorApproval' || expectedStage === 'supervisorApproved') && !state.disposalNumber) {
    throw new Error(`Missing disposalNumber in workflow state file: ${stateFilePath}. Run "03 submits a scrap order for the acquired asset" first.`);
  }

  if (expectedStage && state.stage !== expectedStage) {
    throw new Error(`Expected workflow stage "${expectedStage}", but found "${state.stage}". Run the required previous flow or create a new asset.`);
  }

  return state as WorkflowState;
}
