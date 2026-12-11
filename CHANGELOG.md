# nautilus-wallet

## 2.2.0

### Minor Changes

- Move token burning to Send, available in developer mode, where tokens can be burned alone or along with a payment. ([#451](https://github.com/nautls/nautilus-wallet/pull/451)) Thanks [@arobsn](https://github.com/arobsn)!
- Flag scam and NSFW tokens in transaction history, and mask web addresses in token names. ([#455](https://github.com/nautls/nautilus-wallet/pull/455)) Thanks [@arobsn](https://github.com/arobsn)!
- Move Send, Swap and Receive to buttons on the home screen, and Home and Activity to the header. Read-only wallets show only Receive. ([#451](https://github.com/nautls/nautilus-wallet/pull/451)) Thanks [@arobsn](https://github.com/arobsn)!
- Name ErgoDEX pools, the SigmaUSD bank, Babel Fee contracts and the Nautilus service fee when reviewing a transaction. ([#453](https://github.com/nautls/nautilus-wallet/pull/453)) Thanks [@arobsn](https://github.com/arobsn)!
- Remove token minting and the dApps tab. ([#451](https://github.com/nautls/nautilus-wallet/pull/451)) Thanks [@arobsn](https://github.com/arobsn)!
- Remove the SigmaUSD dApp, as Swap now mints and redeems SigUSD and SigRSV and shows the bank's reserve ratio. ([#451](https://github.com/nautls/nautilus-wallet/pull/451)) Thanks [@arobsn](https://github.com/arobsn)!
- Show what a transaction takes from and adds to your wallet as one list of signed amounts when reviewing it, and name where each output goes in plainer words. ([#453](https://github.com/nautls/nautilus-wallet/pull/453)) Thanks [@arobsn](https://github.com/arobsn)!
- Redesign Send with labeled fields and a section per recipient, and let a removed recipient be restored. ([#454](https://github.com/nautls/nautilus-wallet/pull/454)) Thanks [@arobsn](https://github.com/arobsn)!
- Add Swap, which trades at the best price across ErgoDEX, SigmaUSD, LithosDex and hodlERG. ([#448](https://github.com/nautls/nautilus-wallet/pull/448)) Thanks [@arobsn](https://github.com/arobsn)!
- Use new wallet avatars. Each wallet's avatar changes once with this update. ([#451](https://github.com/nautls/nautilus-wallet/pull/451)) Thanks [@arobsn](https://github.com/arobsn)!
- Move the wallet optimizer from the dApps tab to the wallet settings. ([#451](https://github.com/nautls/nautilus-wallet/pull/451)) Thanks [@arobsn](https://github.com/arobsn)!

### Patch Changes

- Fix app header flashing brighter while a page slides in ([#461](https://github.com/nautls/nautilus-wallet/pull/461)) Thanks [@arobsn](https://github.com/arobsn)!
- Fix avatar seed encoding for old browsers ([#459](https://github.com/nautls/nautilus-wallet/pull/459)) Thanks [@arobsn](https://github.com/arobsn)!
- Search assets inline from the tab row, by name or token ID. ([#455](https://github.com/nautls/nautilus-wallet/pull/455)) Thanks [@arobsn](https://github.com/arobsn)!
- Show the tokens a transaction pays its network fee with when reviewing it, instead of a Babel Fee swap. ([#453](https://github.com/nautls/nautilus-wallet/pull/453)) Thanks [@arobsn](https://github.com/arobsn)!
- Fix change being shown as sent to your address when reviewing a transaction. Change is now left out, unless it carries assets you receive, where it shows the address they go to. ([#453](https://github.com/nautls/nautilus-wallet/pull/453)) Thanks [@arobsn](https://github.com/arobsn)!
- Show only what a transaction adds to or takes from a contract it spends, instead of the contract's whole balance, when reviewing it. ([#453](https://github.com/nautls/nautilus-wallet/pull/453)) Thanks [@arobsn](https://github.com/arobsn)!
- Fix a light flash when opening the wallet in dark mode on a light system theme. ([#451](https://github.com/nautls/nautilus-wallet/pull/451)) Thanks [@arobsn](https://github.com/arobsn)!
- Fix the network fee resetting to the minimum when its settings are opened in Swap. ([#448](https://github.com/nautls/nautilus-wallet/pull/448)) Thanks [@arobsn](https://github.com/arobsn)!
- Round fiat values in amount fields to the nearest digit instead of up. ([#448](https://github.com/nautls/nautilus-wallet/pull/448)) Thanks [@arobsn](https://github.com/arobsn)!
- Fix the empty space below the action buttons in some Android browsers. ([#449](https://github.com/nautls/nautilus-wallet/pull/449)) Thanks [@arobsn](https://github.com/arobsn)!
- Rename the wallet optimizer to wallet health. ([#455](https://github.com/nautls/nautilus-wallet/pull/455)) Thanks [@arobsn](https://github.com/arobsn)!

## 2.2.0-beta.0

### Minor Changes

- Move token burning to Send, available in developer mode, where tokens can be burned alone or along with a payment. ([#451](https://github.com/nautls/nautilus-wallet/pull/451)) Thanks [@arobsn](https://github.com/arobsn)!
- Flag scam and NSFW tokens in transaction history, and mask web addresses in token names. ([#455](https://github.com/nautls/nautilus-wallet/pull/455)) Thanks [@arobsn](https://github.com/arobsn)!
- Move Send, Swap and Receive to buttons on the home screen, and Home and Activity to the header. Read-only wallets show only Receive. ([#451](https://github.com/nautls/nautilus-wallet/pull/451)) Thanks [@arobsn](https://github.com/arobsn)!
- Name ErgoDEX pools, the SigmaUSD bank, Babel Fee contracts and the Nautilus service fee when reviewing a transaction. ([#453](https://github.com/nautls/nautilus-wallet/pull/453)) Thanks [@arobsn](https://github.com/arobsn)!
- Remove token minting and the dApps tab. ([#451](https://github.com/nautls/nautilus-wallet/pull/451)) Thanks [@arobsn](https://github.com/arobsn)!
- Remove the SigmaUSD dApp, as Swap now mints and redeems SigUSD and SigRSV and shows the bank's reserve ratio. ([#451](https://github.com/nautls/nautilus-wallet/pull/451)) Thanks [@arobsn](https://github.com/arobsn)!
- Show what a transaction takes from and adds to your wallet as one list of signed amounts when reviewing it, and name where each output goes in plainer words. ([#453](https://github.com/nautls/nautilus-wallet/pull/453)) Thanks [@arobsn](https://github.com/arobsn)!
- Redesign Send with labeled fields and a section per recipient, and let a removed recipient be restored. ([#454](https://github.com/nautls/nautilus-wallet/pull/454)) Thanks [@arobsn](https://github.com/arobsn)!
- Add Swap, which trades at the best price across ErgoDEX, SigmaUSD, LithosDex and hodlERG. ([#448](https://github.com/nautls/nautilus-wallet/pull/448)) Thanks [@arobsn](https://github.com/arobsn)!
- Use new wallet avatars. Each wallet's avatar changes once with this update. ([#451](https://github.com/nautls/nautilus-wallet/pull/451)) Thanks [@arobsn](https://github.com/arobsn)!
- Move the wallet optimizer from the dApps tab to the wallet settings. ([#451](https://github.com/nautls/nautilus-wallet/pull/451)) Thanks [@arobsn](https://github.com/arobsn)!

### Patch Changes

- Search assets inline from the tab row, by name or token ID. ([#455](https://github.com/nautls/nautilus-wallet/pull/455)) Thanks [@arobsn](https://github.com/arobsn)!
- Show the tokens a transaction pays its network fee with when reviewing it, instead of a Babel Fee swap. ([#453](https://github.com/nautls/nautilus-wallet/pull/453)) Thanks [@arobsn](https://github.com/arobsn)!
- Fix change being shown as sent to your address when reviewing a transaction. Change is now left out, unless it carries assets you receive, where it shows the address they go to. ([#453](https://github.com/nautls/nautilus-wallet/pull/453)) Thanks [@arobsn](https://github.com/arobsn)!
- Show only what a transaction adds to or takes from a contract it spends, instead of the contract's whole balance, when reviewing it. ([#453](https://github.com/nautls/nautilus-wallet/pull/453)) Thanks [@arobsn](https://github.com/arobsn)!
- Fix a light flash when opening the wallet in dark mode on a light system theme. ([#451](https://github.com/nautls/nautilus-wallet/pull/451)) Thanks [@arobsn](https://github.com/arobsn)!
- Fix the network fee resetting to the minimum when its settings are opened in Swap. ([#448](https://github.com/nautls/nautilus-wallet/pull/448)) Thanks [@arobsn](https://github.com/arobsn)!
- Round fiat values in amount fields to the nearest digit instead of up. ([#448](https://github.com/nautls/nautilus-wallet/pull/448)) Thanks [@arobsn](https://github.com/arobsn)!
- Fix the empty space below the action buttons in some Android browsers. ([#449](https://github.com/nautls/nautilus-wallet/pull/449)) Thanks [@arobsn](https://github.com/arobsn)!
- Rename the wallet optimizer to wallet health. ([#455](https://github.com/nautls/nautilus-wallet/pull/455)) Thanks [@arobsn](https://github.com/arobsn)!

## 2.1.0

### Minor Changes

- Open dApp requests in a tab on Android and other browsers without popup windows. ([#445](https://github.com/nautls/nautilus-wallet/pull/445)) Thanks [@arobsn](https://github.com/arobsn)!
- Show the total value of each address when receiving, with its assets listed in the address details. ([#439](https://github.com/nautls/nautilus-wallet/pull/439)) Thanks [@arobsn](https://github.com/arobsn)!
- Animate balance changes and show how much the wallet balance changed. ([#418](https://github.com/nautls/nautilus-wallet/pull/418)) Thanks [@arobsn](https://github.com/arobsn)!
- Redesign the transaction history with compact rows that open each transaction's details. ([#440](https://github.com/nautls/nautilus-wallet/pull/440)) Thanks [@arobsn](https://github.com/arobsn)!
- Warn when the wallet is fragmented. ([#422](https://github.com/nautls/nautilus-wallet/pull/422)) Thanks [@arobsn](https://github.com/arobsn)!
- Copy the wallet address from the header ([#418](https://github.com/nautls/nautilus-wallet/pull/418)) Thanks [@arobsn](https://github.com/arobsn)!
- Update SigmaUSD rates as the relay reports changes, and let a SigmaUSD swap follow one still pending. ([#418](https://github.com/nautls/nautilus-wallet/pull/418)) Thanks [@arobsn](https://github.com/arobsn)!
- Update transaction history as the relay reports changes. ([#418](https://github.com/nautls/nautilus-wallet/pull/418)) Thanks [@arobsn](https://github.com/arobsn)!
- Replace GraphQL server with hergmes relay. The relay server setting replaces the GraphQL server setting, and testnet builds need one set to sign and send transactions. ([#418](https://github.com/nautls/nautilus-wallet/pull/418)) Thanks [@arobsn](https://github.com/arobsn)!
- Update balances and block height as the relay reports changes, instead of checking every few seconds. ([#418](https://github.com/nautls/nautilus-wallet/pull/418)) Thanks [@arobsn](https://github.com/arobsn)!
- Add sending to names through third-party name services you enable in settings. ([#438](https://github.com/nautls/nautilus-wallet/pull/438)) Thanks [@arobsn](https://github.com/arobsn)!
- Mark the part of your balance that comes from incoming transactions not yet confirmed. ([#418](https://github.com/nautls/nautilus-wallet/pull/418)) Thanks [@arobsn](https://github.com/arobsn)!
- Explain what canceling a transaction does in its review, including the pending transactions that spend its outputs and are canceled with it. ([#418](https://github.com/nautls/nautilus-wallet/pull/418)) Thanks [@arobsn](https://github.com/arobsn)!
- Redesign the receive screen, with address actions moved to a menu. ([#439](https://github.com/nautls/nautilus-wallet/pull/439)) Thanks [@arobsn](https://github.com/arobsn)!
- Add a list of relay servers to choose from in settings, with the status of each. ([#428](https://github.com/nautls/nautilus-wallet/pull/428)) Thanks [@arobsn](https://github.com/arobsn)!
- Price tokens from ErgoDEX and LithosDex pools read through the relay. ([#425](https://github.com/nautls/nautilus-wallet/pull/425)) Thanks [@arobsn](https://github.com/arobsn)!
- Remove the 0-conf setting and always let unconfirmed assets be spent, shown in balances and served to dApps. ([#418](https://github.com/nautls/nautilus-wallet/pull/418)) Thanks [@arobsn](https://github.com/arobsn)!

### Patch Changes

- Replace the retired `ipfs.io` gateway with `ipfs.orbitor.dev`, so NFT images load again. ([#443](https://github.com/nautls/nautilus-wallet/pull/443)) Thanks [@arobsn](https://github.com/arobsn)!
- Sort Babel fee rates numerically with BigNumber and require post-swap box liquidity above the minimum box value. ([#426](https://github.com/nautls/nautilus-wallet/pull/426)) Thanks [@a-shannon](https://github.com/a-shannon)!
- Fix balance change animation playing when opening the wallet or switching wallets ([#427](https://github.com/nautls/nautilus-wallet/pull/427)) Thanks [@arobsn](https://github.com/arobsn)!
- Gate connector transaction signing on wallet loading and connected wallet ID matching, and discard superseded concurrent wallet loads. ([#426](https://github.com/nautls/nautilus-wallet/pull/426)) Thanks [@a-shannon](https://github.com/a-shannon)!
- Skip content script injection and messaging setup on non-HTML documents. ([#426](https://github.com/nautls/nautilus-wallet/pull/426)) Thanks [@a-shannon](https://github.com/a-shannon)!
- Use the configured network, display the signing address, and close cleanly on terminal errors in the data signing view. ([#426](https://github.com/nautls/nautilus-wallet/pull/426)) Thanks [@a-shannon](https://github.com/a-shannon)!
- Keep the demurrage alert when switching back to a wallet shortly after it synced. ([#418](https://github.com/nautls/nautilus-wallet/pull/418)) Thanks [@arobsn](https://github.com/arobsn)!
- Add an option to show the full address and script hash of contracts when reviewing transactions. ([#439](https://github.com/nautls/nautilus-wallet/pull/439)) Thanks [@arobsn](https://github.com/arobsn)!
- Highlight the first and last characters of full addresses. ([#439](https://github.com/nautls/nautilus-wallet/pull/439)) Thanks [@arobsn](https://github.com/arobsn)!
- Show the index of your own addresses when receiving and reviewing transactions. ([#439](https://github.com/nautls/nautilus-wallet/pull/439)) Thanks [@arobsn](https://github.com/arobsn)!
- Show wrong passwords under the password field instead of in a notification. ([#418](https://github.com/nautls/nautilus-wallet/pull/418)) Thanks [@arobsn](https://github.com/arobsn)!
- Show the name and decimals of tokens whose mint is still pending. ([#436](https://github.com/nautls/nautilus-wallet/pull/436)) Thanks [@arobsn](https://github.com/arobsn)!
- Sort tokens by the value you hold, with known tokens first. ([#439](https://github.com/nautls/nautilus-wallet/pull/439)) Thanks [@arobsn](https://github.com/arobsn)!
- Measure relay server latency on a warm connection. ([#434](https://github.com/nautls/nautilus-wallet/pull/434)) Thanks [@arobsn](https://github.com/arobsn)!
- Ignore picks of relay servers that are still being checked, offline, on another network or outdated. ([#434](https://github.com/nautls/nautilus-wallet/pull/434)) Thanks [@arobsn](https://github.com/arobsn)!
- Clear the SigmaUSD amounts once a swap is sent. ([#418](https://github.com/nautls/nautilus-wallet/pull/418)) Thanks [@arobsn](https://github.com/arobsn)!
- Show an icon in notifications for sent transactions, completed actions and errors. ([#418](https://github.com/nautls/nautilus-wallet/pull/418)) Thanks [@arobsn](https://github.com/arobsn)!
- Show notifications at the top of the popup, and show signing and password errors next to the button that failed. ([#418](https://github.com/nautls/nautilus-wallet/pull/418)) Thanks [@arobsn](https://github.com/arobsn)!

## 2.1.0-beta.2

### Minor Changes

- Show the total value of each address when receiving, with its assets listed in the address details. ([#439](https://github.com/nautls/nautilus-wallet/pull/439)) Thanks [@arobsn](https://github.com/arobsn)!
- Redesign the transaction history with compact rows that open each transaction's details. ([#440](https://github.com/nautls/nautilus-wallet/pull/440)) Thanks [@arobsn](https://github.com/arobsn)!
- Add sending to names through third-party name services you enable in settings. ([#438](https://github.com/nautls/nautilus-wallet/pull/438)) Thanks [@arobsn](https://github.com/arobsn)!
- Redesign the receive screen, with address actions moved to a menu. ([#439](https://github.com/nautls/nautilus-wallet/pull/439)) Thanks [@arobsn](https://github.com/arobsn)!

### Patch Changes

- Add an option to show the full address and script hash of contracts when reviewing transactions. ([#439](https://github.com/nautls/nautilus-wallet/pull/439)) Thanks [@arobsn](https://github.com/arobsn)!
- Highlight the first and last characters of full addresses. ([#439](https://github.com/nautls/nautilus-wallet/pull/439)) Thanks [@arobsn](https://github.com/arobsn)!
- Show the index of your own addresses when receiving and reviewing transactions. ([#439](https://github.com/nautls/nautilus-wallet/pull/439)) Thanks [@arobsn](https://github.com/arobsn)!
- Show the name and decimals of tokens whose mint is still pending. ([#436](https://github.com/nautls/nautilus-wallet/pull/436)) Thanks [@arobsn](https://github.com/arobsn)!
- Sort tokens by the value you hold, with known tokens first. ([#439](https://github.com/nautls/nautilus-wallet/pull/439)) Thanks [@arobsn](https://github.com/arobsn)!

## 2.1.0-beta.1

### Minor Changes

- Show which pending transactions wait on others in the history, and how many a cancel drops. ([#432](https://github.com/nautls/nautilus-wallet/pull/432)) Thanks [@arobsn](https://github.com/arobsn)!
- Group the transaction history by day and collapse transactions with many assets. ([#432](https://github.com/nautls/nautilus-wallet/pull/432)) Thanks [@arobsn](https://github.com/arobsn)!

### Patch Changes

- Measure relay server latency on a warm connection. ([#434](https://github.com/nautls/nautilus-wallet/pull/434)) Thanks [@arobsn](https://github.com/arobsn)!
- Ignore picks of relay servers that are still being checked, offline, on another network or outdated. ([#434](https://github.com/nautls/nautilus-wallet/pull/434)) Thanks [@arobsn](https://github.com/arobsn)!

## 2.1.0-beta.0

### Minor Changes

- Animate balance changes and show how much the wallet balance changed. ([#418](https://github.com/nautls/nautilus-wallet/pull/418)) Thanks [@arobsn](https://github.com/arobsn)!
- Warn when the wallet is fragmented. ([#422](https://github.com/nautls/nautilus-wallet/pull/422)) Thanks [@arobsn](https://github.com/arobsn)!
- Copy the wallet address from the header ([#418](https://github.com/nautls/nautilus-wallet/pull/418)) Thanks [@arobsn](https://github.com/arobsn)!
- Update SigmaUSD rates as the relay reports changes, and let a SigmaUSD swap follow one still pending. ([#418](https://github.com/nautls/nautilus-wallet/pull/418)) Thanks [@arobsn](https://github.com/arobsn)!
- Update transaction history as the relay reports changes. ([#418](https://github.com/nautls/nautilus-wallet/pull/418)) Thanks [@arobsn](https://github.com/arobsn)!
- Replace GraphQL server with hergmes relay. The relay server setting replaces the GraphQL server setting, and testnet builds need one set to sign and send transactions. ([#418](https://github.com/nautls/nautilus-wallet/pull/418)) Thanks [@arobsn](https://github.com/arobsn)!
- Update balances and block height as the relay reports changes, instead of checking every few seconds. ([#418](https://github.com/nautls/nautilus-wallet/pull/418)) Thanks [@arobsn](https://github.com/arobsn)!
- Mark the part of your balance that comes from incoming transactions not yet confirmed. ([#418](https://github.com/nautls/nautilus-wallet/pull/418)) Thanks [@arobsn](https://github.com/arobsn)!
- Explain what canceling a transaction does in its review, including the pending transactions that spend its outputs and are canceled with it. ([#418](https://github.com/nautls/nautilus-wallet/pull/418)) Thanks [@arobsn](https://github.com/arobsn)!
- Add a list of relay servers to choose from in settings, with the status of each. ([#428](https://github.com/nautls/nautilus-wallet/pull/428)) Thanks [@arobsn](https://github.com/arobsn)!
- Price tokens from ErgoDEX and LithosDex pools read through the relay. ([#425](https://github.com/nautls/nautilus-wallet/pull/425)) Thanks [@arobsn](https://github.com/arobsn)!
- Remove the 0-conf setting and always let unconfirmed assets be spent, shown in balances and served to dApps. ([#418](https://github.com/nautls/nautilus-wallet/pull/418)) Thanks [@arobsn](https://github.com/arobsn)!

### Patch Changes

- Sort Babel fee rates numerically with BigNumber and require post-swap box liquidity above the minimum box value. ([#426](https://github.com/nautls/nautilus-wallet/pull/426)) Thanks [@a-shannon](https://github.com/a-shannon)!
- Fix balance change animation playing when opening the wallet or switching wallets ([#427](https://github.com/nautls/nautilus-wallet/pull/427)) Thanks [@arobsn](https://github.com/arobsn)!
- Gate connector transaction signing on wallet loading and connected wallet ID matching, and discard superseded concurrent wallet loads. ([#426](https://github.com/nautls/nautilus-wallet/pull/426)) Thanks [@a-shannon](https://github.com/a-shannon)!
- Skip content script injection and messaging setup on non-HTML documents. ([#426](https://github.com/nautls/nautilus-wallet/pull/426)) Thanks [@a-shannon](https://github.com/a-shannon)!
- Use the configured network, display the signing address, and close cleanly on terminal errors in the data signing view. ([#426](https://github.com/nautls/nautilus-wallet/pull/426)) Thanks [@a-shannon](https://github.com/a-shannon)!
- Keep the demurrage alert when switching back to a wallet shortly after it synced. ([#418](https://github.com/nautls/nautilus-wallet/pull/418)) Thanks [@arobsn](https://github.com/arobsn)!
- Show wrong passwords under the password field instead of in a notification. ([#418](https://github.com/nautls/nautilus-wallet/pull/418)) Thanks [@arobsn](https://github.com/arobsn)!
- Clear the SigmaUSD amounts once a swap is sent. ([#418](https://github.com/nautls/nautilus-wallet/pull/418)) Thanks [@arobsn](https://github.com/arobsn)!
- Show an icon in notifications for sent transactions, completed actions and errors. ([#418](https://github.com/nautls/nautilus-wallet/pull/418)) Thanks [@arobsn](https://github.com/arobsn)!
- Show notifications at the top of the popup, and show signing and password errors next to the button that failed. ([#418](https://github.com/nautls/nautilus-wallet/pull/418)) Thanks [@arobsn](https://github.com/arobsn)!

## 2.0.0

### Major Changes

- Add master password support. Each wallet can use it or keep its own password. ([#398](https://github.com/nautls/nautilus-wallet/pull/398)) Thanks [@arobsn](https://github.com/arobsn)!
- Add persistent sessions with a configurable timeout. Wallets that use the master password can sign without retyping it until the session times out. ([#398](https://github.com/nautls/nautilus-wallet/pull/398)) Thanks [@arobsn](https://github.com/arobsn)!

### Minor Changes

- Show the wallet balance in ERG when no fiat rate is available, instead of zero. ([#410](https://github.com/nautls/nautilus-wallet/pull/410)) Thanks [@arobsn](https://github.com/arobsn)!
- Support signing transactions with ErgoTree v3 contracts. These transactions are checked by the configured GraphQL server before they're returned or submitted; Ledger and partial signing don't support them yet. ([#412](https://github.com/nautls/nautilus-wallet/pull/412)) Thanks [@arobsn](https://github.com/arobsn)!
- Flag insecure dApp origins on connector requests. ([#398](https://github.com/nautls/nautilus-wallet/pull/398)) Thanks [@arobsn](https://github.com/arobsn)!
- Upgrade wallet secret encryption. Existing wallets are upgraded on their next unlock. ([#398](https://github.com/nautls/nautilus-wallet/pull/398)) Thanks [@arobsn](https://github.com/arobsn)!
- Localize number and currency formatting. ([#398](https://github.com/nautls/nautilus-wallet/pull/398)) Thanks [@arobsn](https://github.com/arobsn)!
- Add multi-recipient transactions. ([#398](https://github.com/nautls/nautilus-wallet/pull/398)) Thanks [@arobsn](https://github.com/arobsn)!
- Add the Native Tokens app for minting and burning tokens. ([#398](https://github.com/nautls/nautilus-wallet/pull/398)) Thanks [@arobsn](https://github.com/arobsn)!
- Add a password strength meter when creating or changing a password. ([`562640f`](https://github.com/nautls/nautilus-wallet/commit/562640fd7b747dd30f46e3ff40d724c20394f641)) Thanks [@arobsn](https://github.com/arobsn)!
- Remove the Buy ERG button from the assets view. ([#414](https://github.com/nautls/nautilus-wallet/pull/414)) Thanks [@arobsn](https://github.com/arobsn)!
- Group related settings under clear headings. ([#403](https://github.com/nautls/nautilus-wallet/pull/403)) Thanks [@arobsn](https://github.com/arobsn)!
- Delay enabling sign buttons on dApp requests to prevent accidental or lured approvals. ([#398](https://github.com/nautls/nautilus-wallet/pull/398)) Thanks [@arobsn](https://github.com/arobsn)!
- Let dApps choose which address signs each input with `ergo.sign_tx(tx, { signers })`, for Ledger wallets and ErgoTree v3 transactions. ([#412](https://github.com/nautls/nautilus-wallet/pull/412)) Thanks [@arobsn](https://github.com/arobsn)!
- Refresh the interface with a new color palette and redesigned views. ([#398](https://github.com/nautls/nautilus-wallet/pull/398)) Thanks [@arobsn](https://github.com/arobsn)!
- Add an option to re-sync a wallet. ([#398](https://github.com/nautls/nautilus-wallet/pull/398)) Thanks [@arobsn](https://github.com/arobsn)!

### Patch Changes

- Stop balances from flickering when switching wallets. ([#415](https://github.com/nautls/nautilus-wallet/pull/415)) Thanks [@arobsn](https://github.com/arobsn)!
- Align the wallet balance to the left and make the master password prompt more compact. ([#410](https://github.com/nautls/nautilus-wallet/pull/410)) Thanks [@arobsn](https://github.com/arobsn)!
- Fix the backup alert flickering when switching wallets. ([`562640f`](https://github.com/nautls/nautilus-wallet/commit/562640fd7b747dd30f46e3ff40d724c20394f641)) Thanks [@arobsn](https://github.com/arobsn)!
- Fix the Banxa link on the Buy ERG button. ([`562640f`](https://github.com/nautls/nautilus-wallet/commit/562640fd7b747dd30f46e3ff40d724c20394f641)) Thanks [@arobsn](https://github.com/arobsn)!
- Speed up forms that handle asset amounts. ([#409](https://github.com/nautls/nautilus-wallet/pull/409)) Thanks [@arobsn](https://github.com/arobsn)!
- Harden the dApp connector against pages that try to act for another origin. ([#398](https://github.com/nautls/nautilus-wallet/pull/398)) Thanks [@arobsn](https://github.com/arobsn)!
- Use consistent wording and capitalization across the interface. ([#401](https://github.com/nautls/nautilus-wallet/pull/401)) Thanks [@arobsn](https://github.com/arobsn)!
- Fix the drawer close button ignoring clicks while an empty password field has focus. ([#406](https://github.com/nautls/nautilus-wallet/pull/406)) Thanks [@arobsn](https://github.com/arobsn)!
- Rewrite form error messages and link them to their fields for screen readers. ([#401](https://github.com/nautls/nautilus-wallet/pull/401)) Thanks [@arobsn](https://github.com/arobsn)!
- Show hidden amounts the same way on every screen. ([#410](https://github.com/nautls/nautilus-wallet/pull/410)) Thanks [@arobsn](https://github.com/arobsn)!
- Add HNS token icon. ([#398](https://github.com/nautls/nautilus-wallet/pull/398)) Thanks [@arobsn](https://github.com/arobsn)!
- Use WebHID as the default Ledger transport. ([#398](https://github.com/nautls/nautilus-wallet/pull/398)) Thanks [@arobsn](https://github.com/arobsn)!
- Fix the interface briefly showing the default language on open. ([`562640f`](https://github.com/nautls/nautilus-wallet/commit/562640fd7b747dd30f46e3ff40d724c20394f641)) Thanks [@arobsn](https://github.com/arobsn)!
- Use the minimum box value for Babel fee token-only outputs. ([#398](https://github.com/nautls/nautilus-wallet/pull/398)) Thanks [@arobsn](https://github.com/arobsn)!
- Fix balances and theme briefly showing defaults when the popup opens. ([`9dbc904`](https://github.com/nautls/nautilus-wallet/commit/9dbc90459dcd6f769e7809bc9de22b70d1eb4197)) Thanks [@arobsn](https://github.com/arobsn)!
- Stop offering to consolidate or optimize read-only wallets, which can't sign the transaction. ([#410](https://github.com/nautls/nautilus-wallet/pull/410)) Thanks [@arobsn](https://github.com/arobsn)!
- Show SigmaUSD swap errors under the amount they apply to. ([#401](https://github.com/nautls/nautilus-wallet/pull/401)) Thanks [@arobsn](https://github.com/arobsn)!
- Restyle the SigmaUSD app to match the rest of the wallet. ([`562640f`](https://github.com/nautls/nautilus-wallet/commit/562640fd7b747dd30f46e3ff40d724c20394f641)) Thanks [@arobsn](https://github.com/arobsn)!
- Show keyboard focus on tab panels. ([#410](https://github.com/nautls/nautilus-wallet/pull/410)) Thanks [@arobsn](https://github.com/arobsn)!
- Fix the unreadable demurrage warning text and give every wallet alert the same compact actions. ([#410](https://github.com/nautls/nautilus-wallet/pull/410)) Thanks [@arobsn](https://github.com/arobsn)!
- Fix wallet header resizing when the popup opens. ([`f9031df`](https://github.com/nautls/nautilus-wallet/commit/f9031dfdb3ece305dcbb9d51111606968743fb1b)) Thanks [@arobsn](https://github.com/arobsn)!
- Fix the wallet staying in a loading state when it fails to load. ([`562640f`](https://github.com/nautls/nautilus-wallet/commit/562640fd7b747dd30f46e3ff40d724c20394f641)) Thanks [@arobsn](https://github.com/arobsn)!

## 2.0.0-beta.3

### Minor Changes

- Support signing transactions with ErgoTree v3 contracts. These transactions are checked by the configured GraphQL server before they're returned or submitted; Ledger and partial signing don't support them yet. ([#412](https://github.com/nautls/nautilus-wallet/pull/412)) Thanks [@arobsn](https://github.com/arobsn)!
- Remove the Buy ERG button from the assets view. ([#414](https://github.com/nautls/nautilus-wallet/pull/414)) Thanks [@arobsn](https://github.com/arobsn)!
- Let dApps choose which address signs each input with `ergo.sign_tx(tx, { signers })`, for Ledger wallets and ErgoTree v3 transactions. ([#412](https://github.com/nautls/nautilus-wallet/pull/412)) Thanks [@arobsn](https://github.com/arobsn)!

## 2.0.0-alpha.2

### Minor Changes

- 6ff9d97: Show the wallet balance in ERG when no fiat rate is available, instead of zero.

### Patch Changes

- 6ff9d97: Align the wallet balance to the left and make the master password prompt more compact.
- 6ff9d97: Show hidden amounts the same way on every screen.
- 6ff9d97: Stop offering to consolidate or optimize read-only wallets, which can't sign the transaction.
- 6ff9d97: Show keyboard focus on tab panels.
- 6ff9d97: Fix the unreadable demurrage warning text and give every wallet alert the same compact actions.

## 2.0.0-alpha.1

### Patch Changes

- 148fa8f: Speed up forms that handle asset amounts.
- 13eb2fc: Fix the drawer close button ignoring clicks while an empty password field has focus.
- 9dbc904: Fix balances and theme briefly showing defaults when the popup opens.
- f9031df: Fix wallet header resizing when the popup opens.

## 2.0.0-alpha.0

### Major Changes

- 46dbd6f: Add master password support. Each wallet can use it or keep its own password.
- 46dbd6f: Add persistent sessions with a configurable timeout. Wallets that use the master password can sign without retyping it until the session times out.

### Minor Changes

- 46dbd6f: Flag insecure dApp origins on connector requests.
- 46dbd6f: Upgrade wallet secret encryption. Existing wallets are upgraded on their next unlock.
- 46dbd6f: Localize number and currency formatting.
- 46dbd6f: Add multi-recipient transactions.
- 46dbd6f: Add the Native Tokens app for minting and burning tokens.
- 562640f: Add a password strength meter when creating or changing a password.
- baa7e71: Group related settings under clear headings.
- 46dbd6f: Delay enabling sign buttons on dApp requests to prevent accidental or lured approvals.
- 46dbd6f: Refresh the interface with a new color palette and redesigned views.
- 46dbd6f: Add an option to re-sync a wallet.

### Patch Changes

- 562640f: Fix the backup alert flickering when switching wallets.
- 562640f: Fix the Banxa link on the Buy ERG button.
- 46dbd6f: Harden the dApp connector against pages that try to act for another origin.
- 4082efe: Use consistent wording and capitalization across the interface.
- 5f39237: Rewrite form error messages and link them to their fields for screen readers.
- 46dbd6f: Add HNS token icon.
- 46dbd6f: Use WebHID as the default Ledger transport.
- 562640f: Fix the interface briefly showing the default language on open.
- 46dbd6f: Use the minimum box value for Babel fee token-only outputs.
- 5582195: Show SigmaUSD swap errors under the amount they apply to.
- 562640f: Restyle the SigmaUSD app to match the rest of the wallet.
- 562640f: Fix the wallet staying in a loading state when it fails to load.
