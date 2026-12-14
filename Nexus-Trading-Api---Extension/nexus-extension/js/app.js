const EXTENSION_VERSION=chrome.runtime.getManifest().version;function escapeHtml(e){if(null==e)return"";const t=String(e),n={"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"};return t.replace(/[&<>"']/g,e=>n[e])}function escapeAttr(e){return null==e?"":String(e).replace(/[&<>"']/g,e=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[e]))}let state={user:null,wallets:[],token:null,password:null,selectedWallet:null,selectedChain:null,twoFAPending:!1,pendingLoginEmail:null,pendingLoginPassword:null,pendingWalletType:null,settings:{},gasSettings:{},currentToken:null,currentTokenBalance:0,currentQuoteToken:null,currentDexId:null,currentDexVersion:null,currentLabels:null,isFourMeme:!1,lastEvmWalletId:null,lastSolanaWalletId:null,serverConfig:null,currentPairData:null};function compareVersions(e,t){const n=e.split(".").map(Number),a=t.split(".").map(Number);for(let e=0;e<Math.max(n.length,a.length);e++){const t=n[e]||0,o=a[e]||0;if(t<o)return-1;if(t>o)return 1}return 0}async function checkServerConfig(){try{const e=await fetch(`https://nexus-aio.com/trading/system/config?version=${EXTENSION_VERSION}`);if(!e.ok)return null;const t=await e.json();return state.serverConfig=t,t.updateRequired||t.minimumVersion&&compareVersions(EXTENSION_VERSION,t.minimumVersion)<0?{blocked:!0,reason:"update_required",config:t}:t.maintenanceMode?{blocked:!0,reason:"maintenance",config:t}:t.features&&!1===t.features.trading?{blocked:!0,reason:"trading_disabled",config:t}:{blocked:!1,config:t}}catch(e){return null}}function showUpdateRequired(e){const t=document.getElementById("screen-update-required");if(t){const n=t.querySelector(".current-version"),a=t.querySelector(".required-version"),o=t.querySelector(".download-update-btn");n&&(n.textContent=`Current: v${EXTENSION_VERSION}`),a&&(a.textContent=`Required: v${e.minimumVersion||e.version}`),o&&e.downloadUrl&&(o.onclick=()=>window.open(e.downloadUrl,"_blank"))}show("update-required")}function showMaintenance(e){const t=document.getElementById("screen-maintenance");if(t){const n=t.querySelector(".maintenance-message");n&&e.maintenanceMessage&&(n.textContent=e.maintenanceMessage)}show("maintenance")}const DEFAULT_GAS_SETTINGS={ethereum:{mode:"multiplier",multiplier:1.1,maxFeeGwei:null,priorityFeeGwei:null},base:{mode:"multiplier",multiplier:1.1,maxFeeGwei:null,priorityFeeGwei:null},arbitrum:{mode:"multiplier",multiplier:1.1,maxFeeGwei:null,priorityFeeGwei:null},polygon:{mode:"multiplier",multiplier:1.1,maxFeeGwei:null,priorityFeeGwei:null},avalanche:{mode:"multiplier",multiplier:1.1,maxFeeGwei:null,priorityFeeGwei:null},bsc:{mode:"multiplier",multiplier:1.1,gasPriceGwei:null},solana:{mode:"multiplier",multiplier:1,priorityFee:null}},SOLANA_BASE_PRIORITY_FEE=1e-4;let displayKeyModalTimeout=null;const EVM_CHAINS=["ethereum","base","arbitrum","polygon","avalanche","bsc"],SOLANA_CHAINS=["solana"];function getChainType(e){return SOLANA_CHAINS.includes(e)?"SOLANA":EVM_CHAINS.includes(e)?"EVM":null}function getNativeSymbol(e){return{ethereum:"ETH",base:"ETH",arbitrum:"ETH",polygon:"MATIC",avalanche:"AVAX",bsc:"BNB",solana:"SOL"}[e]||"ETH"}function show(e){document.querySelectorAll(".screen").forEach(e=>e.classList.remove("active")),document.getElementById(`screen-${e}`).classList.add("active"),"loading"!==e&&document.getElementById("screen-loading").classList.add("hidden")}function showError(e,t){const n=document.getElementById(e);n&&(n.textContent=t,n.classList.add("show"))}function clearError(e){const t=document.getElementById(e);t&&(t.textContent="",t.classList.remove("show"))}function showSuccess(e,t){const n=document.getElementById(e);n&&(n.textContent=t,n.classList.add("show"))}function clearSuccess(e){const t=document.getElementById(e);t&&(t.textContent="",t.classList.remove("show"))}const lockoutCountdowns={};function startLockoutCountdown(e,t,n=null){lockoutCountdowns[e]&&clearInterval(lockoutCountdowns[e]);let a=t;const o=n?document.getElementById(n):null;o&&(o.disabled=!0);const updateMessage=()=>{if(a<=0)return clearInterval(lockoutCountdowns[e]),delete lockoutCountdowns[e],clearError(e),void(o&&(o.disabled=!1));const t=Math.floor(a/60),n=a%60;showError(e,`Try again in ${t>0?`${t}m ${n}s`:`${n}s`}`),a--};updateMessage(),lockoutCountdowns[e]=setInterval(updateMessage,1e3)}function handleLockoutError(e,t,n=null){if(e.retryAfter&&e.retryAfter>0)return startLockoutCountdown(t,e.retryAfter,n),!0;if("ACCOUNT_LOCKED"===e.code){const a=e.message&&e.message.match(/(\d+)\s*seconds?/);if(a){return startLockoutCountdown(t,parseInt(a[1],10),n),!0}return showError(t,e.message||"Account locked. Please wait."),!0}if(e.message&&e.message.includes("Too many attempts")){const a=e.message.match(/(\d+)\s*seconds?/);if(a){return startLockoutCountdown(t,parseInt(a[1],10),n),!0}}return!1}async function initApp(){try{const e=await checkServerConfig();if(e&&e.blocked){if("update_required"===e.reason)return void showUpdateRequired(e.config);if("maintenance"===e.reason)return void showMaintenance(e.config);if("trading_disabled"===e.reason)return void showMaintenance({maintenanceMessage:"Trading is temporarily disabled. Please try again later."})}const t=await Storage.get("token");if(!t)return void show("auth");show("loading"),state.token=t;const n=await api.getMe();if(state.user=n.user||n,state.user.needsPassword)return void show("set-password");if(!await Storage.get("password")&&("google"===state.user.authMethod||"both"===state.user.authMethod))return void show("unlock");const a=await api.listWallets();state.wallets=a.wallets||a.data||[],state.lastEvmWalletId=await Storage.get("lastEvmWalletId"),state.lastSolanaWalletId=await Storage.get("lastSolanaWalletId"),await loadSettings(),await loadGasSettings(),updateWalletSelect();const o=await Storage.get("selectedWalletId");if(o&&state.wallets.some(e=>e._id===o))document.getElementById("select-wallet").value=o,state.selectedWallet=state.wallets.find(e=>e._id===o);else if(state.wallets.length>0){const e=state.wallets.find(e=>"EVM"===(e.type||"EVM"));state.selectedWallet=e||state.wallets[0],document.getElementById("select-wallet").value=state.selectedWallet._id}updateChainSelector();const s=await Storage.get("selectedChain");s?(document.getElementById("select-chain").value=s,state.selectedChain=s):(document.getElementById("select-chain").value="ethereum",state.selectedChain="ethereum"),updateManageWallets(),populateSettings(),await load2FAStatus(),checkAdminAccess(),refreshBalances(),show("dashboard")}catch(e){if(["Invalid credentials","Invalid token","Access denied","Unauthorized","Token has expired","Session not found"].some(t=>e.message?.includes(t))||"TOKEN_EXPIRED"===e.code||"SESSION_INVALID"===e.code)await Storage.remove("token"),await Storage.remove("password"),show("auth");else{const e=await Storage.get("token");e?(state.token=e,show("dashboard"),showToast("Connection issue. Please refresh if needed.")):show("auth")}}}async function loadSettings(){state.settings=await Storage.get("settings")||{buyAmount:"0.1",slippage:"1",panelTransparency:1,buyButtons:["0.1","0.5","1","2","3","4","5","6"],sellButtons:["10","25","50","100"],approveAfterBuy:!1},state.settings.buyButtons||(state.settings.buyButtons=["0.1","0.5","1","2","3","4","5","6"]),state.settings.sellButtons||(state.settings.sellButtons=["10","25","50","100"]);const e=await Storage.get("tradingBotPanel");e&&void 0!==e.opacity?state.settings.panelTransparency=e.opacity:void 0!==state.settings.panelTransparency&&null!==state.settings.panelTransparency||(state.settings.panelTransparency=1),void 0===state.settings.approveAfterBuy&&(state.settings.approveAfterBuy=!1)}async function loadGasSettings(){const e=await Storage.get("gasSettings");state.gasSettings=e?{...DEFAULT_GAS_SETTINGS,...e}:{...DEFAULT_GAS_SETTINGS}}function populateGasSettings(){["ethereum","base","arbitrum","polygon","avalanche","bsc"].forEach(e=>{const t=document.querySelector(`.gas-chain-card[data-chain="${e}"]`);if(!t)return;const n=state.gasSettings[e]||DEFAULT_GAS_SETTINGS[e],a=n.mode||"multiplier";t.querySelectorAll(".gas-mode-btn").forEach(e=>{e.classList.toggle("active",e.dataset.mode===a)});const o=t.querySelector(".gas-multiplier-section"),s=t.querySelector(".gas-custom-section");o&&(o.style.display="multiplier"===a?"block":"none"),s&&(s.style.display="custom"===a?"block":"none");const l=t.querySelector(".gas-multiplier");l&&(l.value=n.multiplier||1.1);const r=t.querySelector(".gas-max-fee"),d=t.querySelector(".gas-priority-fee");r&&(r.value=n.maxFeeGwei||""),d&&(d.value=n.priorityFeeGwei||"");const i=t.querySelector(".gas-price-legacy");i&&(i.value=n.gasPriceGwei||"")});const e=document.querySelector('.gas-chain-card[data-chain="solana"]');if(e){const t=state.gasSettings.solana||DEFAULT_GAS_SETTINGS.solana,n=t.mode||"multiplier";e.querySelectorAll(".gas-mode-btn").forEach(e=>{e.classList.toggle("active",e.dataset.mode===n)});const a=e.querySelector(".gas-multiplier-section"),o=e.querySelector(".gas-custom-section");a&&(a.style.display="multiplier"===n?"block":"none"),o&&(o.style.display="custom"===n?"block":"none");const s=e.querySelector(".gas-multiplier");s&&(s.value=t.multiplier||1);const l=e.querySelector(".gas-priority-fee-sol");l&&(l.value=t.priorityFee||"")}}async function handleSaveGasSettings(){try{clearError("error-gas");const e={};["ethereum","base","arbitrum","polygon","avalanche","bsc"].forEach(t=>{const n=document.querySelector(`.gas-chain-card[data-chain="${t}"]`);if(!n)return;const a=n.querySelector(".gas-mode-btn.active")?.dataset.mode||"multiplier",o=n.querySelector(".gas-multiplier"),s=parseFloat(o?.value)||1.1;if("bsc"===t){const o=n.querySelector(".gas-price-legacy"),l=o?.value?parseFloat(o.value):null;e[t]={mode:a,multiplier:Math.max(.5,Math.min(10,s)),gasPriceGwei:l}}else{const o=n.querySelector(".gas-max-fee"),l=n.querySelector(".gas-priority-fee"),r=o?.value?parseFloat(o.value):null,d=l?.value?parseFloat(l.value):null;e[t]={mode:a,multiplier:Math.max(.5,Math.min(10,s)),maxFeeGwei:r,priorityFeeGwei:d}}});const t=document.querySelector('.gas-chain-card[data-chain="solana"]');if(t){const n=t.querySelector(".gas-mode-btn.active")?.dataset.mode||"multiplier",a=t.querySelector(".gas-multiplier"),o=parseFloat(a?.value)||1,s=t.querySelector(".gas-priority-fee-sol"),l=s?.value?parseFloat(s.value):null;e.solana={mode:n,multiplier:Math.max(.5,Math.min(100,o)),priorityFee:l}}state.gasSettings=e,await Storage.set("gasSettings",e),showToast("Gas settings saved!"),show("dashboard")}catch(e){showError("error-gas",e.message)}}function getGasSettingsForChain(e){const t=state.gasSettings[e]||DEFAULT_GAS_SETTINGS[e];if(!t)return null;if("solana"===e){const e=t.mode||"multiplier";let n;if("custom"===e&&t.priorityFee)n=t.priorityFee;else{n=1e-4*(t.multiplier||1)}return{mode:e,multiplier:t.multiplier||1,priorityFee:n}}return{mode:t.mode||"multiplier",multiplier:t.multiplier||1.1,maxFeeGwei:t.maxFeeGwei||null,priorityFeeGwei:t.priorityFeeGwei||null,gasPriceGwei:t.gasPriceGwei||null}}function populateSettings(){const e=document.getElementById("setting-buy-amount"),t=document.getElementById("setting-slippage"),n=document.getElementById("setting-panel-transparency"),a=document.getElementById("setting-approve-after-buy");e&&(e.value=state.settings.buyAmount||"0.1"),t&&(t.value=state.settings.slippage||"1"),n&&(n.value=Math.round(100*(state.settings.panelTransparency||1))),a&&(a.checked=state.settings.approveAfterBuy||!1);const o=state.settings.buyButtons||["0.1","0.5","1","2","3","4","5","6"];for(let e=1;e<=8;e++){const t=document.getElementById(`setting-buy-btn-${e}`);t&&(t.value=o[e-1]||"")}const s=state.settings.sellButtons||["10","25","50","100"];for(let e=1;e<=4;e++){const t=document.getElementById(`setting-sell-btn-${e}`);t&&(t.value=s[e-1]||"")}const l=document.getElementById("buy-amount"),r=document.getElementById("slippage");l&&(l.value=state.settings.buyAmount||"0.1"),r&&(r.value=state.settings.slippage||"1"),applyButtonSettings()}function applyButtonSettings(){const e=state.settings.buyButtons||["0.1","0.5","1","2","3","4","5","6"];document.querySelectorAll(".quick-grid .quick-btn.buy-btn").forEach((t,n)=>{e[n]&&(t.dataset.amount=e[n],t.textContent=e[n])});const t=state.settings.sellButtons||["10","25","50","100"];document.querySelectorAll(".quick-grid .quick-btn.sell-btn").forEach((e,n)=>{t[n]&&(e.dataset.percent=t[n],e.textContent=`${t[n]}%`)})}function updateManageWallets(){const e=document.getElementById("wallets-container");e&&(e.innerHTML="",state.wallets&&0!==state.wallets.length?state.wallets.forEach(t=>{const n=t.type||"EVM",a=n.toLowerCase(),o=document.createElement("div");o.className="wallet-card",o.innerHTML=`\n      <div class="wallet-info">\n        <h4>${escapeHtml(t.name)}</h4>\n        <small class="wallet-address" title="${escapeAttr(t.address)}">${escapeHtml((t.address||"0x...").substring(0,15))}...</small>\n      </div>\n      <span class="wallet-type-badge ${escapeAttr(a)}">${escapeHtml(n)}</span>\n      <div class="wallet-actions">\n        <button type="button" class="copy-address-btn" data-address="${escapeAttr(t.address)}" title="Copy Address">📋</button>\n        <button type="button" class="show-key-btn" data-id="${escapeAttr(t._id)}" data-name="${escapeAttr(t.name)}" title="Show Private Key">🔑</button>\n        <button type="button" class="edit-wallet-btn" data-id="${escapeAttr(t._id)}" data-name="${escapeAttr(t.name)}" title="Edit">✏️</button>\n        <button type="button" class="auth-orders-btn" data-id="${escapeAttr(t._id)}" data-authorized="${t.orderAuthorized?'true':'false'}" title="${t.orderAuthorized?'Revoke Order Auth':'Authorize for Orders'}">${t.orderAuthorized?'🔓':'🔒'}</button>\n        <button type="button" class="delete-wallet-btn" data-id="${escapeAttr(t._id)}" title="Delete">🗑️</button>\n      </div>\n    `,e.appendChild(o),o.querySelector(".auth-orders-btn").addEventListener("click",function(){const wid=this.dataset.id,isAuth=this.dataset.authorized==="true";if(isAuth){(async()=>{try{await api.revokeWalletOrders(wid);showToast("Order auth revoked");const _r=await api.listWallets();state.wallets=_r.wallets||_r.data||[];updateManageWallets();updateWalletSelect()}catch(err){showToast(err.message||"Failed","error")}})()}else{window._authWalletId=wid;document.getElementById("wallet-auth-password").value="";document.getElementById("wallet-auth-error").textContent="";document.getElementById("wallet-auth-form").style.display="block"}}),o.querySelector(".copy-address-btn").addEventListener("click",e=>{copyToClipboard(e.target.dataset.address,"Address copied!")}),o.querySelector(".show-key-btn").addEventListener("click",e=>{showPrivateKeyPrompt(e.target.dataset.id,e.target.dataset.name)}),o.querySelector(".edit-wallet-btn").addEventListener("click",e=>{editWallet(e.target.dataset.id,e.target.dataset.name)}),o.querySelector(".delete-wallet-btn").addEventListener("click",e=>{deleteWalletConfirm(e.target.dataset.id)})}):e.innerHTML='<p style="text-align: center; color: #a0aec0; padding: 20px;">No wallets yet. Add one to get started!</p>')}function copyToClipboard(e,t="Copied!"){const n=document.createElement("textarea");n.value=e,n.style.position="fixed",n.style.left="-9999px",n.style.top="-9999px",document.body.appendChild(n),n.focus(),n.select();try{document.execCommand("copy")?showToast(t):showToast("Failed to copy","error")}catch(e){showToast("Failed to copy","error")}document.body.removeChild(n)}function getExplorerUrl(e,t){const n={ethereum:"https://etherscan.io",base:"https://basescan.org",arbitrum:"https://arbiscan.io",polygon:"https://polygonscan.com",avalanche:"https://snowtrace.io",bsc:"https://bscscan.com",solana:"https://solscan.io"}[e];return n&&t?`${n}/tx/${t}`:null}function showToast(e,t="success",n=null){const a=document.getElementById("toast-notification");a&&a.remove();const o=document.createElement("div");o.id="toast-notification",o.className=`toast toast-${t}`,o.textContent=e,o.style.cssText=`\n    position: fixed;\n    bottom: 20px;\n    left: 50%;\n    transform: translateX(-50%);\n    background: ${"success"===t?"var(--accent)":"error"===t?"#e53e3e":"var(--bg-secondary)"};\n    color: ${"success"===t?"#000":"#fff"};\n    padding: 10px 20px;\n    border-radius: 8px;\n    font-size: 13px;\n    font-weight: 500;\n    z-index: 10000;\n    animation: toastIn 0.3s ease;\n    box-shadow: 0 4px 12px rgba(0,0,0,0.3);\n    ${n?"cursor: pointer;":""}\n  `,n&&(o.title="Click to view transaction",o.addEventListener("click",()=>{window.open(n,"_blank")})),document.body.appendChild(o),setTimeout(()=>{o.style.animation="toastOut 0.3s ease forwards",setTimeout(()=>o.remove(),300)},2e3)}async function showPrivateKeyPrompt(e,t){state.pendingShowKeyWalletId=e,state.pendingShowKeyWalletName=t;const n=state.twoFAEnabled||!1;document.getElementById("auth-key-wallet-name").textContent=t,document.getElementById("auth-key-password").value="",document.getElementById("auth-key-2fa-group").style.display=n?"block":"none",document.getElementById("auth-key-2fa").value="",document.getElementById("auth-key-modal").style.display="flex",clearError("error-auth-key")}async function handleAuthKeySubmit(e){e.preventDefault();const t=document.getElementById("auth-key-password").value,n=document.getElementById("auth-key-2fa").value,a=state.pendingShowKeyWalletId;if(t)try{clearError("error-auth-key");if(t!==await Storage.get("password"))return void showError("error-auth-key","Incorrect password");if(state.twoFAEnabled){if(!n||6!==n.length)return void showError("error-auth-key","Please enter your 6-digit 2FA code");try{if(!(await api.verify2FALogin(n)).success)return void showError("error-auth-key","Invalid 2FA code")}catch(e){return void showError("error-auth-key","Invalid 2FA code")}}const e=await api.getWalletPrivateKey(a,t);if(!e.success||!e.privateKey)return void showError("error-auth-key",e.message||"Failed to retrieve private key");document.getElementById("auth-key-modal").style.display="none",document.getElementById("display-key-wallet-name").textContent=state.pendingShowKeyWalletName,document.getElementById("display-private-key").textContent=e.privateKey,document.getElementById("display-key-modal").style.display="flex",state.pendingShowKeyWalletId=null,state.pendingShowKeyWalletName=null,displayKeyModalTimeout&&clearTimeout(displayKeyModalTimeout),displayKeyModalTimeout=setTimeout(()=>{displayKeyModalTimeout=null,closeDisplayKeyModal()},6e4)}catch(e){showError("error-auth-key",e.message||"Authentication failed")}else showError("error-auth-key","Password is required")}function closeAuthKeyModal(){document.getElementById("auth-key-modal").style.display="none",document.getElementById("auth-key-password").value="",document.getElementById("auth-key-2fa").value="",state.pendingShowKeyWalletId=null,state.pendingShowKeyWalletName=null}function closeDisplayKeyModal(){displayKeyModalTimeout&&(clearTimeout(displayKeyModalTimeout),displayKeyModalTimeout=null),document.getElementById("display-key-modal").style.display="none",document.getElementById("display-private-key").textContent=""}function copyDisplayedKey(){copyToClipboard(document.getElementById("display-private-key").textContent,"Private key copied! Clear your clipboard after use.")}function attachListeners(){document.getElementById("tab-login")?.addEventListener("click",()=>{document.getElementById("form-login").style.display="flex",document.getElementById("form-signup").style.display="none",document.getElementById("form-2fa").style.display="none",document.getElementById("auth-tabs-container").style.display="flex",document.getElementById("tab-login").classList.add("active"),document.getElementById("tab-signup").classList.remove("active")}),document.getElementById("tab-signup")?.addEventListener("click",()=>{document.getElementById("form-login").style.display="none",document.getElementById("form-signup").style.display="flex",document.getElementById("form-2fa").style.display="none",document.getElementById("auth-tabs-container").style.display="flex",document.getElementById("tab-signup").classList.add("active"),document.getElementById("tab-login").classList.remove("active")}),document.getElementById("btn-back-2fa")?.addEventListener("click",e=>{e.preventDefault(),document.getElementById("form-2fa").style.display="none",document.getElementById("form-login").style.display="flex",document.getElementById("auth-tabs-container").style.display="flex",document.getElementById("twofa-code").value="",clearError("error-2fa")}),document.getElementById("form-login")?.addEventListener("submit",handleLogin),document.getElementById("form-signup")?.addEventListener("submit",handleSignup),document.getElementById("form-2fa")?.addEventListener("submit",handleVerify2FA),document.getElementById("btn-google-login")?.addEventListener("click",handleGoogleLogin),document.getElementById("btn-google-signup")?.addEventListener("click",handleGoogleLogin),document.getElementById("form-set-password")?.addEventListener("submit",handleSetPassword),document.getElementById("form-unlock")?.addEventListener("submit",handleUnlock),document.getElementById("btn-refresh")?.addEventListener("click",refreshBalances),document.getElementById("btn-logout")?.addEventListener("click",handleLogout),document.getElementById("btn-settings")?.addEventListener("click",async()=>{const e=await Storage.get("tradingBotPanel");e&&void 0!==e.opacity&&(state.settings.panelTransparency=e.opacity),populateSettings(),show("settings")}),document.getElementById("btn-profile")?.addEventListener("click",()=>{populateProfile(),show("profile")}),document.getElementById("btn-gas")?.addEventListener("click",()=>{populateGasSettings(),show("gas")}),document.getElementById("btn-manage-wallets")?.addEventListener("click",()=>show("manage")),document.getElementById("select-wallet")?.addEventListener("change",onWalletChange),document.getElementById("select-chain")?.addEventListener("change",onChainChange),document.getElementById("btn-buy")?.addEventListener("click",handleBuyPreview),document.getElementById("btn-sell")?.addEventListener("click",handleSellPreview);const e=document.getElementById("btn-expand-contract"),t=document.getElementById("contract-input-container"),n=document.getElementById("contract-address");e&&t&&e.addEventListener("click",async()=>{const a="none"!==t.style.display;if(t.style.display=a?"none":"flex",e.classList.toggle("expanded",!a),!a)try{window.parent.postMessage({type:"REQUEST_DEXSCREENER_DATA"},"*"),n.focus()}catch(e){n.focus()}}),window.addEventListener("message",async e=>{const{type:t,chain:n,pairAddress:a,tokenAddress:o,url:s,source:l,gmgnData:r,fourMemeData:d,scrapedTokenInfo:i}=e.data||{};if(("DEXSCREENER_DATA"===t||"DEXSCREENER_AUTO_DETECT"===t)&&(window.lastScrapedTokenInfo=i||null,n&&(a||o))){state.currentToken=null,state.currentQuoteToken=null,state.currentTokenBalance=0,state.currentDexId=null,state.currentPairData=null,state.currentDexVersion=null,state.currentLabels=null,document.getElementById("hidden-base-token-address").value="",document.getElementById("hidden-pair-address").value="",document.getElementById("hidden-quote-token-address").value="",document.getElementById("hidden-price-native").value="",document.getElementById("hidden-token-decimals").value="";const e=getChainType(n);await autoSelectWalletForChain(n,e);const t=document.getElementById("select-chain");if(t&&n){t.value=n,state.selectedChain=n,Storage.set("selectedChain",n);const e=document.getElementById("solana-api-notice");e&&(e.style.display="solana"===n?"flex":"none")}const s=document.getElementById("contract-address"),i=a||o;s&&(s.value=i);try{"gmgn"===l&&r?await handleGmgnData(n,r):"fourmeme"===l&&d?await handleFourMemeData(n,d):await handleContractAddressChange(n,i)}catch(e){}}}),n?.addEventListener("change",async()=>{const e=n.value.trim(),t=document.getElementById("select-chain").value||state.selectedChain,a=e.startsWith("0x"),o=e.length>=32&&/^[1-9A-HJ-NP-Za-km-z]+$/.test(e);e&&(a||o)&&await handleContractAddressChange(t,e)}),document.getElementById("buy-amount")?.addEventListener("input",()=>{const e=document.getElementById("hidden-price-native").value,t=parseFloat(document.getElementById("slippage").value)||1,n=parseFloat(document.getElementById("buy-amount").value)||0,a=state.currentToken?.symbol||"TOKEN",o=document.getElementById("select-chain"),s=getNativeSymbol(o?.value||state.selectedChain||"ethereum"),l=!state.currentQuoteToken||!state.currentQuoteToken.address||dexscreener.isWrappedNativeToken(state.currentQuoteToken.address);if(e&&n>0){const o=dexscreener.calculateBuyOutput(n,e,t),r=parseFloat(parseFloat(o.expectedAmount).toFixed(0)).toLocaleString(),d=l?`≈ ${r} ${a}`:`${s} → ${state.currentQuoteToken?.symbol||"?"} → ≈ ${r} ${a}`;document.getElementById("buy-expected").textContent=d,document.getElementById("buy-preview").style.display="block"}else document.getElementById("buy-preview").style.display="none"}),document.getElementById("sell-percent")?.addEventListener("input",()=>{const e=document.getElementById("hidden-price-native").value,t=parseFloat(document.getElementById("slippage").value)||1,n=parseFloat(document.getElementById("sell-percent").value)||0,a=document.getElementById("select-chain"),o=getNativeSymbol(a?.value||state.selectedChain||"ethereum");let s=o;if(state.currentQuoteToken&&state.currentQuoteToken.symbol){dexscreener.isWrappedNativeToken(state.currentQuoteToken.address)||(s=state.currentQuoteToken.symbol)}const l=document.getElementById("token-balance-value"),r=parseFloat(l?.textContent||0)||state.currentTokenBalance||0;if(e&&n>0&&r>0){const a=r*n/100,l=dexscreener.calculateSellOutput(a,e,t),d=s!==o?`≈ ${l.expectedAmount} ${s} → ${o}`:`≈ ${l.expectedAmount} ${s}`;document.getElementById("sell-expected").textContent=d,document.getElementById("sell-preview").style.display="block"}else document.getElementById("sell-preview").style.display="none"}),document.getElementById("slippage")?.addEventListener("input",()=>{const e=document.getElementById("buy-amount");e&&e.value&&e.dispatchEvent(new Event("input"));const t=document.getElementById("sell-percent");t&&t.value&&t.dispatchEvent(new Event("input"))}),document.querySelectorAll(".quick-grid .quick-btn.buy-btn, .buy-amounts .quick-amount-btn").forEach(e=>{e.addEventListener("click",async t=>{t.preventDefault();const n=e.dataset.amount,a=document.getElementById("buy-amount");a.value=n,a.dispatchEvent(new Event("input")),await executeBuyTrade()})}),document.querySelectorAll(".quick-grid .quick-btn.sell-btn, .sell-amounts .quick-amount-btn").forEach(e=>{e.addEventListener("click",async t=>{t.preventDefault();const n=parseFloat(e.dataset.percent),a=document.getElementById("sell-percent");a.value=n,a.dispatchEvent(new Event("input")),await executeSellTrade()})}),document.getElementById("btn-back-manage")?.addEventListener("click",()=>show("dashboard")),document.getElementById("btn-add-wallet")?.addEventListener("click",showAddWalletForm),document.querySelectorAll(".wallet-type-btn").forEach(e=>{e.addEventListener("click",()=>{onWalletTypeSelected(e.dataset.type)})}),document.getElementById("btn-cancel-type")?.addEventListener("click",hideAddWalletForm),document.querySelectorAll(".wallet-action-btn").forEach(e=>{e.addEventListener("click",()=>{onWalletActionSelected(e.dataset.action)})}),document.getElementById("btn-back-action")?.addEventListener("click",()=>{hideAllWalletForms(),document.getElementById("wallet-type-selection").style.display="flex"}),document.getElementById("form-add-wallet")?.addEventListener("submit",handleAddWallet),document.getElementById("btn-cancel-add")?.addEventListener("click",hideAddWalletForm),document.getElementById("form-generate-wallet")?.addEventListener("submit",handleGenerateWallet),document.getElementById("btn-cancel-generate")?.addEventListener("click",hideAddWalletForm),document.getElementById("btn-copy-key")?.addEventListener("click",copyGeneratedKey),document.getElementById("btn-close-generated")?.addEventListener("click",hideAddWalletForm),document.getElementById("form-edit-wallet")?.addEventListener("submit",handleEditWallet),document.getElementById("btn-cancel-edit")?.addEventListener("click",hideEditWalletForm),document.getElementById("form-auth-key")?.addEventListener("submit",handleAuthKeySubmit),document.getElementById("btn-auth-key-cancel")?.addEventListener("click",closeAuthKeyModal),document.getElementById("auth-key-backdrop")?.addEventListener("click",closeAuthKeyModal),document.getElementById("btn-copy-display-key")?.addEventListener("click",copyDisplayedKey),document.getElementById("btn-close-display-key")?.addEventListener("click",closeDisplayKeyModal),document.getElementById("display-key-backdrop")?.addEventListener("click",closeDisplayKeyModal),document.getElementById("btn-no-wallet-confirm")?.addEventListener("click",handleNoWalletConfirm),document.getElementById("btn-no-wallet-cancel")?.addEventListener("click",handleNoWalletCancel),document.getElementById("no-wallet-backdrop")?.addEventListener("click",handleNoWalletCancel),document.getElementById("btn-back-settings")?.addEventListener("click",()=>show("dashboard")),document.getElementById("btn-save-settings")?.addEventListener("click",handleSaveSettings),document.getElementById("btn-setup-2fa")?.addEventListener("click",handle2FASetup),document.getElementById("btn-disable-2fa")?.addEventListener("click",handle2FADisable),document.getElementById("btn-back-profile")?.addEventListener("click",()=>show("dashboard")),document.getElementById("btn-show-change-password")?.addEventListener("click",()=>{document.getElementById("form-change-password").style.display="flex",document.getElementById("btn-show-change-password").style.display="none",clearError("error-change-password"),clearSuccess("success-change-password")}),document.getElementById("btn-cancel-change-password")?.addEventListener("click",()=>{document.getElementById("form-change-password").style.display="none",document.getElementById("btn-show-change-password").style.display="flex",document.getElementById("current-password").value="",document.getElementById("new-password").value="",document.getElementById("confirm-new-password").value="",clearError("error-change-password"),clearSuccess("success-change-password")}),document.getElementById("form-change-password")?.addEventListener("submit",handleChangePassword),document.getElementById("btn-pay-fees")?.addEventListener("click",handlePayFees),document.getElementById("btn-open-admin")?.addEventListener("click",()=>{show("admin"),loadAdminPanel()}),document.getElementById("btn-back-admin")?.addEventListener("click",()=>show("settings")),document.getElementById("btn-refresh-stats")?.addEventListener("click",loadAdminStats),document.getElementById("btn-search-user")?.addEventListener("click",adminSearchUsers),document.getElementById("admin-user-search")?.addEventListener("keypress",e=>{"Enter"===e.key&&adminSearchUsers()}),document.getElementById("btn-set-exempt")?.addEventListener("click",adminSetExempt),document.getElementById("btn-set-custom-fee")?.addEventListener("click",adminSetCustomFee),document.getElementById("btn-reset-fee")?.addEventListener("click",adminResetFee),document.getElementById("btn-set-role")?.addEventListener("click",adminSetRole),document.getElementById("btn-back-gas")?.addEventListener("click",()=>show("dashboard")),document.getElementById("btn-save-gas")?.addEventListener("click",handleSaveGasSettings),document.querySelectorAll(".gas-chain-card").forEach(e=>{e.querySelectorAll(".gas-mode-btn").forEach(t=>{t.addEventListener("click",()=>{e.querySelectorAll(".gas-mode-btn").forEach(e=>e.classList.remove("active")),t.classList.add("active");const n=t.dataset.mode,a=e.querySelector(".gas-multiplier-section"),o=e.querySelector(".gas-custom-section");a&&(a.style.display="multiplier"===n?"block":"none"),o&&(o.style.display="custom"===n?"block":"none")})})}),document.getElementById("btn-ai-chat")?.addEventListener("click",toggleAiPanel),document.getElementById("btn-ai-close")?.addEventListener("click",closeAiPanel),document.getElementById("btn-ai-settings")?.addEventListener("click",showAiApiKeyPrompt),document.getElementById("btn-ai-connect")?.addEventListener("click",showAiApiKeyPrompt),document.getElementById("btn-ai-save-key")?.addEventListener("click",saveAiApiKey),document.getElementById("btn-ai-cancel-key")?.addEventListener("click",cancelAiApiKey),document.getElementById("btn-ai-remove-key")?.addEventListener("click",removeAiApiKey),document.getElementById("btn-ai-send")?.addEventListener("click",sendAiMessage),document.getElementById("ai-chat-input")?.addEventListener("keydown",e=>{"Enter"!==e.key||e.shiftKey||(e.preventDefault(),sendAiMessage())}),document.getElementById("btn-toggle-key-visibility")?.addEventListener("click",toggleApiKeyVisibility)}async function handleLogin(e){e.preventDefault();const t=document.getElementById("login-email").value,n=document.getElementById("login-password").value;try{clearError("error-login");const e=await api.login(t,n);if(!e.success||!e.token&&!e.authToken)throw new Error(e.message||e.error||"Login failed");state.token=e.token||e.authToken,state.password=n,state.user=e.user,await Storage.set("token",state.token),await Storage.set("password",n);const a=await api.get2FAStatus();if(a.enabled||a.googleAuthEnabled||a.data&&a.data.enabled)return state.twoFAPending=!0,document.getElementById("form-login").style.display="none",document.getElementById("form-signup").style.display="none",document.getElementById("auth-tabs-container").style.display="none",document.getElementById("form-2fa").style.display="flex",void clearError("error-2fa");show("loading"),await initApp()}catch(e){handleLockoutError(e,"error-login","btn-login")||showError("error-login",e.message)}}async function handleSignup(e){e.preventDefault();const t=document.getElementById("signup-username").value,n=document.getElementById("signup-email").value,a=document.getElementById("signup-password").value,o=document.getElementById("signup-confirm").value;try{if(clearError("error-signup"),a!==o)throw new Error("Passwords do not match");await api.register(t,n,a,o);const e=await api.login(n,a);state.token=e.token||e.authToken,state.password=a,state.user=e.user,await Storage.set("token",state.token),await Storage.set("password",a),show("loading"),await initApp()}catch(e){showError("error-signup",e.message)}}async function handleUnlock(e){e.preventDefault(),clearError("error-unlock");const t=document.getElementById("unlock-password").value;try{if(!t)throw new Error("Please enter your password");const e=await api.verifyPassword(t);if(!e.success)throw new Error(e.error||e.message||"Incorrect password");await Storage.set("password",t),document.getElementById("unlock-password").value="",show("loading"),await initApp()}catch(e){handleLockoutError(e,"error-unlock","btn-unlock")||showError("error-unlock",e.message)}}async function handleSetPassword(e){e.preventDefault(),clearError("error-set-password");const t=document.getElementById("set-password").value,n=document.getElementById("set-password-confirm").value;try{if(!t||!n)throw new Error("Please fill in both password fields");if(t.length<8)throw new Error("Password must be at least 8 characters");if(!/[A-Z]/.test(t))throw new Error("Password must contain an uppercase letter");if(!/[a-z]/.test(t))throw new Error("Password must contain a lowercase letter");if(!/[0-9]/.test(t))throw new Error("Password must contain a number");if(t!==n)throw new Error("Passwords do not match");const e=await api.setPassword(t,n);if(!e.success)throw new Error(e.error||e.message||"Failed to set password");await Storage.set("password",t),state.user.needsPassword=!1,state.user.authMethod="both",document.getElementById("set-password").value="",document.getElementById("set-password-confirm").value="",show("loading"),await initApp()}catch(e){showError("error-set-password",e.message)}}function populateProfile(){if(!state.user)return;document.getElementById("profile-username").textContent=state.user.username||"-",document.getElementById("profile-email").textContent=state.user.email||"-";const e=state.user.authMethod||"email";document.getElementById("profile-auth-method").textContent={email:"Email & Password",google:"Google Account",both:"Email & Google"}[e]||e;const t=state.user.trading||{};if(document.getElementById("profile-total-trades").textContent=(t.totalTrades||0).toLocaleString(),document.getElementById("profile-total-volume").textContent="$"+(t.totalVolume||0).toLocaleString(void 0,{minimumFractionDigits:2,maximumFractionDigits:2}),loadPendingFees(),state.user.createdAt){const e=new Date(state.user.createdAt);document.getElementById("profile-member-since").textContent=e.toLocaleDateString(void 0,{year:"numeric",month:"short",day:"numeric"})}else document.getElementById("profile-member-since").textContent="-";document.getElementById("form-change-password").style.display="none",document.getElementById("btn-show-change-password").style.display="flex",document.getElementById("current-password").value="",document.getElementById("new-password").value="",document.getElementById("confirm-new-password").value="",clearError("error-change-password"),clearSuccess("success-change-password")}async function loadPendingFees(){const e=document.getElementById("profile-pending-fees"),t=document.getElementById("btn-pay-fees");if(e)try{const n=await api.getPendingFees(),a=n.totalPendingUsd||0;e.textContent="$"+a.toLocaleString(void 0,{minimumFractionDigits:2,maximumFractionDigits:2}),t&&(a>0?(t.style.display="block",t.textContent="Pay Fees",t.disabled=!1):t.style.display="none"),state.pendingFees=n}catch(n){e.textContent="$0.00",t&&(t.style.display="none")}}async function handlePayFees(){const e=document.getElementById("btn-pay-fees");if(!state.pendingFees||state.pendingFees.totalPendingUsd<=0)return void showToast("No pending fees to pay","info");if(!state.wallets||0===state.wallets.length)return void showToast("No wallets available","error");const t=await Storage.get("password");if(t){e&&(e.disabled=!0,e.textContent="Paying...");try{const e=await api.payPendingFees(t);if(!e.success)throw new Error(e.message||"Failed to pay fees");{const t=e.selectedWallet?` via ${e.selectedWallet.name} on ${e.chain}`:"";showToast(`Fees paid: $${e.paid.amountUsd.toFixed(2)}${t}`,"success"),await loadPendingFees(),await refreshBalances()}}catch(t){showToast(t.message||"Failed to pay fees","error"),e&&(e.disabled=!1,e.textContent="Pay Fees")}}else showToast("Please log in again to access your wallet","error")}async function handleChangePassword(e){e.preventDefault(),clearError("error-change-password"),clearSuccess("success-change-password");const t=document.getElementById("current-password").value,n=document.getElementById("new-password").value,a=document.getElementById("confirm-new-password").value;try{if(!t||!n||!a)throw new Error("Please fill in all fields");if(n.length<8)throw new Error("New password must be at least 8 characters");if(!/[A-Z]/.test(n))throw new Error("New password must contain an uppercase letter");if(!/[a-z]/.test(n))throw new Error("New password must contain a lowercase letter");if(!/[0-9]/.test(n))throw new Error("New password must contain a number");if(n!==a)throw new Error("New passwords do not match");if(t===n)throw new Error("New password must be different from current password");const e=await api.changePassword(t,n,a);if(!e.success)throw new Error(e.error||e.message||"Failed to change password");await Storage.set("password",n),document.getElementById("current-password").value="",document.getElementById("new-password").value="",document.getElementById("confirm-new-password").value="",showSuccess("success-change-password","Password changed successfully!"),setTimeout(()=>{document.getElementById("form-change-password").style.display="none",document.getElementById("btn-show-change-password").style.display="flex",clearSuccess("success-change-password")},2e3)}catch(e){showError("error-change-password",e.message)}}async function handleGoogleLogin(e){if(e.preventDefault(),clearError("error-login"),chrome?.identity)try{const e=document.getElementById("btn-google-login");e.innerHTML;e.innerHTML='<svg class="spinner" width="16" height="16" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3" fill="none" stroke-dasharray="31.4" stroke-dashoffset="10"><animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur="1s" repeatCount="indefinite"/></circle></svg> Signing in...',e.disabled=!0;const t=await new Promise((e,t)=>{chrome.identity.getAuthToken({interactive:!0},n=>{chrome.runtime.lastError?t(new Error(chrome.runtime.lastError.message)):n?e(n):t(new Error("No token received"))})}),n=await api.googleLogin(t,"access_token");if(!n.success)throw chrome.identity.removeCachedAuthToken({token:t}),new Error(n.error||n.message||"Google login failed");if(state.token=n.token,state.user=n.user,await Storage.set("token",state.token),n.user.needsPassword)return void show("set-password");if(!await Storage.get("password"))return void show("unlock");show("loading"),await initApp()}catch(e){showError("error-login",e.message||"Google login failed");const t=document.getElementById("btn-google-login");t&&(t.innerHTML='<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/><path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/><path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/><path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/></svg> Continue with Google',t.disabled=!1)}else showError("error-login","Google Sign-In not available in this context")}async function handleVerify2FA(e){e.preventDefault();const t=document.getElementById("twofa-code").value;try{if(clearError("error-2fa"),!t||0===t.trim().length)throw new Error("Please enter your 2FA code");const e=await api.verify2FALogin(t);if(!e.success)throw new Error(e.message||"Invalid code");show("loading"),state.twoFAPending=!1,document.getElementById("twofa-code").value="",document.getElementById("form-login").style.display="flex",document.getElementById("form-2fa").style.display="none",await initApp()}catch(e){handleLockoutError(e,"error-2fa","btn-verify-2fa")||showError("error-2fa",e.message||"Invalid code. Please try again.")}}async function handleLogout(){try{await api.logout()}catch(e){}state={user:null,wallets:[],token:null,password:null,selectedWallet:null,selectedChain:null,twoFAPending:!1,pendingLoginEmail:null,pendingLoginPassword:null,pendingWalletType:null,settings:{},gasSettings:{},currentToken:null,currentTokenBalance:0,currentQuoteToken:null,currentDexId:null,currentDexVersion:null,currentLabels:null,isFourMeme:!1,lastEvmWalletId:null,lastSolanaWalletId:null,serverConfig:null,currentPairData:null},await Storage.remove("token"),await Storage.remove("password"),await Storage.remove("selectedWalletId"),await Storage.remove("selectedChain"),await Storage.remove("lastEvmWalletId"),await Storage.remove("lastSolanaWalletId"),show("auth")}function updateWalletSelect(e=null){const t=document.getElementById("select-wallet");if(!t)return;t.innerHTML='<option value="">Select Wallet...</option>';const n=e?state.wallets.filter(t=>(t.type||"EVM")===e):state.wallets;return n.forEach(e=>{const n=document.createElement("option");n.value=e._id,n.textContent=`${e.name} (${e.type||"EVM"})`,t.appendChild(n)}),n}async function autoSelectWalletForChain(e,t){if(!t)return;if(!state.user||!state.token)return;const n=state.wallets.filter(e=>(e.type||"EVM")===t);if(0===n.length)return void showNoWalletPrompt(t);const a="SOLANA"===t?state.lastSolanaWalletId||await Storage.get("lastSolanaWalletId"):state.lastEvmWalletId||await Storage.get("lastEvmWalletId");let o=null;if(a&&(o=n.find(e=>e._id===a)),o||(o=n[0]),o){state.selectedWallet=o;const e=document.getElementById("select-wallet");e&&(updateWalletSelect(),e.value=o._id),"SOLANA"===t?(state.lastSolanaWalletId=o._id,Storage.set("lastSolanaWalletId",o._id)):(state.lastEvmWalletId=o._id,Storage.set("lastEvmWalletId",o._id)),updateChainSelector(),refreshBalances()}}function showNoWalletPrompt(e){if(!state.user||!state.token)return;const t="SOLANA"===e?"This token is on Solana but you don't have a Solana wallet.":"This token is on an EVM chain but you don't have an EVM wallet.";state.pendingWalletType=e,document.getElementById("no-wallet-message").textContent=t,document.getElementById("no-wallet-type").textContent=e,document.getElementById("no-wallet-modal").style.display="flex"}function handleNoWalletConfirm(){document.getElementById("no-wallet-modal").style.display="none",show("manage"),setTimeout(()=>{document.getElementById("selected-wallet-type").textContent=state.pendingWalletType,document.getElementById("wallet-type-selection").style.display="none",document.getElementById("wallet-action-selection").style.display="flex",document.getElementById("btn-add-wallet").style.display="none"},100)}function handleNoWalletCancel(){document.getElementById("no-wallet-modal").style.display="none",state.pendingWalletType=null}function onWalletChange(){const e=document.getElementById("select-wallet").value;if(state.selectedWallet=state.wallets.find(t=>t._id===e),state.selectedWallet){"SOLANA"===(state.selectedWallet.type||"EVM")?(state.lastSolanaWalletId=state.selectedWallet._id,Storage.set("lastSolanaWalletId",state.selectedWallet._id)):(state.lastEvmWalletId=state.selectedWallet._id,Storage.set("lastEvmWalletId",state.selectedWallet._id)),Storage.set("selectedWalletId",state.selectedWallet._id)}updateChainSelector(),refreshBalances()}function onChainChange(){state.selectedChain=document.getElementById("select-chain").value,state.selectedChain&&Storage.set("selectedChain",state.selectedChain);const e=document.getElementById("solana-api-notice");e&&(e.style.display="solana"===state.selectedChain?"flex":"none"),refreshBalances()}function updateChainSelector(){const e=document.getElementById("select-chain");if(!e)return;let t=[];t=state.selectedWallet?"SOLANA"===state.selectedWallet.type?["solana"]:["ethereum","base","arbitrum","polygon","avalanche","bsc"]:["ethereum","base","arbitrum","polygon","avalanche","bsc","solana"];const n={ethereum:"ETH",base:"BASE",arbitrum:"ARB",polygon:"POLY",avalanche:"AVAX",bsc:"BSC",solana:"SOL"};e.innerHTML='<option value="">Chain...</option>',t.forEach(t=>{const a=document.createElement("option");a.value=t,a.textContent=n[t]||t.toUpperCase(),e.appendChild(a)}),state.selectedChain||(e.value="ethereum",state.selectedChain="ethereum");const a=document.getElementById("solana-api-notice");a&&(a.style.display="solana"===state.selectedChain?"flex":"none")}async function refreshBalances(){if(!state.selectedWallet)return document.getElementById("balance-token-label").textContent="ETH",document.getElementById("balance-native").textContent="--",void(document.getElementById("balance-total").textContent="$--");try{const e=await api.getBalance(state.selectedWallet._id),t=e.wallet||e,n=state.selectedChain||"ethereum",a={ethereum:"ETH",base:"ETH",arbitrum:"ETH",polygon:"MATIC",optimism:"ETH",avalanche:"AVAX",bsc:"BNB",solana:"SOL"}[n]||"ETH";let o=0;if(t.chainBalances&&t.chainBalances[n]){const e=t.chainBalances[n].native;document.getElementById("balance-token-label").textContent=a,document.getElementById("balance-native").textContent=e.balance.toFixed(6),o=e.usdValue||e.balance*(e.price||0)}else document.getElementById("balance-token-label").textContent=a,document.getElementById("balance-native").textContent="0",o=0;document.getElementById("balance-total").textContent="$"+o.toFixed(2)}catch(e){document.getElementById("balance-token-label").textContent="ETH",document.getElementById("balance-native").textContent="0",document.getElementById("balance-total").textContent="$0.00"}}async function fetchAndDisplayTokenBalance(e,t){if(state.selectedWallet&&e){try{const n=await api.getTokenBalance(state.selectedWallet._id,t,e);if(n.success){const t=parseFloat(n.balanceFormatted||0),a=t.toFixed(4),o=n.symbol||state.currentToken?.symbol||"???";if(n.symbol&&state.currentToken){state.currentToken.symbol=n.symbol,state.currentToken.name=n.name||state.currentToken.name;const t=document.getElementById("token-name");t&&(t.textContent=`${n.symbol} - ${state.currentToken.name}`);const a=document.getElementById("btn-expand-contract");if(a){const t=a.querySelector("span:last-child");t&&(t.innerHTML=`<strong style="color: var(--accent);">${escapeHtml(n.symbol)}</strong> · ${escapeHtml(e.substring(0,8))}...`)}const o=document.getElementById("buy-expected");if(o&&o.textContent.includes("≈")){const e=o.textContent.match(/≈\s*([0-9,.]+)/)?.[1]||"?";o.textContent=`≈ ${e} ${n.symbol}`}}const s=document.getElementById("token-balance-value");s&&(s.textContent=n.balanceFormatted);const l=document.getElementById("token-balance");return l&&(l.textContent=`${a} ${o}`,l.style.display="inline",l.style.color="var(--accent)"),n.decimals&&(document.getElementById("hidden-token-decimals").value=n.decimals),state.currentTokenBalance=t,updateSellButtonsState(t),n}{const e=document.getElementById("token-balance");if(e){const t=state.currentToken?.symbol||"???";e.textContent=`0 ${t}`,e.style.display="inline"}const t=document.getElementById("token-balance-value");t&&(t.textContent="0"),state.currentTokenBalance=0,updateSellButtonsState(0)}}catch(e){updateSellButtonsState(0)}return null}}function updateSellButtonsState(e){const t=e>0,n=document.getElementById("btn-sell"),a=document.querySelectorAll(".sell-percent-btn");n&&(n.disabled=!t,n.style.opacity=t?"1":"0.5",n.style.cursor=t?"pointer":"not-allowed"),a.forEach(e=>{e.disabled=!t,e.style.opacity=t?"1":"0.5",e.style.cursor=t?"pointer":"not-allowed"})}function showAddWalletForm(){hideAllWalletForms(),document.getElementById("wallet-type-selection").style.display="flex",document.getElementById("btn-add-wallet").style.display="none"}function hideAllWalletForms(){document.getElementById("wallet-type-selection").style.display="none",document.getElementById("wallet-action-selection").style.display="none",document.getElementById("form-add-wallet").style.display="none",document.getElementById("form-generate-wallet").style.display="none",document.getElementById("generated-key-display").style.display="none",document.getElementById("form-edit-wallet").style.display="none"}function hideAddWalletForm(){hideAllWalletForms(),document.getElementById("btn-add-wallet").style.display="block"}function hideEditWalletForm(){document.getElementById("form-edit-wallet").style.display="none"}function onWalletTypeSelected(e){state.pendingWalletType=e,hideAllWalletForms(),document.getElementById("selected-wallet-type").textContent=e,document.getElementById("wallet-action-selection").style.display="flex"}function onWalletActionSelected(e){const t=state.pendingWalletType||"EVM";hideAllWalletForms(),"generate"===e?(document.getElementById("generate-wallet-type").textContent=t,document.getElementById("generate-wallet-type-input").value=t,document.getElementById("form-generate-wallet").style.display="flex"):(document.getElementById("import-wallet-type").textContent=t,document.getElementById("add-wallet-type").value=t,document.getElementById("form-add-wallet").style.display="flex")}async function handleEditWallet(e){e.preventDefault();const t=e.target.dataset.walletId,n=document.getElementById("edit-wallet-name").value;try{clearError("error-edit-wallet");await api.updateWallet(t,{name:n});const e=state.wallets.findIndex(e=>e._id===t);e>=0&&(state.wallets[e].name=n),updateWalletSelect(),updateManageWallets(),hideEditWalletForm(),showToast("Wallet updated!")}catch(e){showError("error-edit-wallet",e.message)}}async function handleAddWallet(e){e.preventDefault();const t=document.getElementById("add-wallet-name").value;let n=document.getElementById("add-wallet-privkey").value.trim();const a=document.getElementById("add-wallet-address").value.trim(),o=document.getElementById("add-wallet-type").value||"EVM";try{if(clearError("error-add-wallet"),!t)throw new Error("Wallet name is required");if(!n)throw new Error("Private key is required");if("SOLANA"===o&&!a)throw new Error("Address is required for Solana wallets");const e=await Storage.get("password");if(!e)throw new Error("No password found. Please login again.");const s=await api.importWallet(t,o,n,e,a||null),l=s.wallet||s.data;l&&state.wallets.push(l),updateWalletSelect(),updateChainSelector(),updateManageWallets(),hideAddWalletForm(),document.getElementById("form-add-wallet").reset(),showToast("Wallet imported!")}catch(e){showError("error-add-wallet",e.message)}}async function handleGenerateWallet(e){e.preventDefault();const t=document.getElementById("generate-wallet-name").value,n=document.getElementById("generate-wallet-type-input").value||"EVM";try{clearError("error-generate-wallet");const e=await Storage.get("password");if(!e)throw new Error("No password found. Please login again.");const a=await api.generateWallet(t,n,e);if(a.wallet&&(state.wallets.push(a.wallet),a.generatedKey&&a.generatedKey.privateKey)){const t=await Crypto.encrypt(a.generatedKey.privateKey,e);await Storage.setWallet(a.wallet._id,{encryptedKey:t})}a.generatedKey?(document.getElementById("generated-address").textContent=a.wallet?.address||"--",document.getElementById("generated-private-key").textContent=a.generatedKey.privateKey,hideAllWalletForms(),document.getElementById("generated-key-display").style.display="flex"):(hideAddWalletForm(),showToast("Wallet generated!")),updateWalletSelect(),updateChainSelector(),updateManageWallets(),document.getElementById("form-generate-wallet").reset()}catch(e){showError("error-generate-wallet",e.message)}}function copyGeneratedKey(){const e=document.getElementById("generated-private-key").textContent,t=document.createElement("textarea");t.value=e,t.style.position="fixed",t.style.left="-9999px",t.style.top="-9999px",document.body.appendChild(t),t.focus(),t.select();try{document.execCommand("copy")?showToast("Private key copied!"):showToast("Failed to copy","error")}catch(e){showToast("Failed to copy","error")}document.body.removeChild(t)}function editWallet(e,t){document.getElementById("form-edit-wallet").style.display="flex",document.getElementById("edit-wallet-name").value=t,document.getElementById("form-edit-wallet").dataset.walletId=e}function deleteWalletConfirm(e){confirm("Delete this wallet? This cannot be undone.")&&deleteWallet(e)}async function deleteWallet(e){try{clearError("error-manage"),await api.deleteWallet(e),state.wallets=state.wallets.filter(t=>t._id!==e),updateWalletSelect(),updateManageWallets(),showToast("Wallet deleted")}catch(e){showError("error-manage",e.message)}}async function handleGmgnData(e,t){try{const n=t.biggest_pool_address||t.pool?.pool_address,a=t.address,o=t.symbol||"TOKEN",s=t.name||"Unknown Token";if(!n)return void await handleContractAddressChange(e,a);document.getElementById("chain-detected").textContent=`${o} · Fetching price...`,document.getElementById("chain-detected").style.display="block",document.getElementById("chain-detected").style.color="var(--accent)",document.getElementById("token-name").textContent=`${o} - ${s}`,document.getElementById("token-name").style.display="block",await handleContractAddressChange(e,n)}catch(n){const a=t.address;a?await handleContractAddressChange(e,a):(document.getElementById("chain-detected").textContent=`Error: ${n.message}`,document.getElementById("chain-detected").style.display="block",document.getElementById("chain-detected").style.color="var(--error)")}}async function handleFourMemeData(e,t){try{if(t.baseToken&&t.quoteToken&&dexscreener.isWrappedNativeToken(t.baseToken.address)&&!dexscreener.isWrappedNativeToken(t.quoteToken.address)){const e=t.baseToken;t.baseToken=t.quoteToken,t.quoteToken=e,t.priceNative&&parseFloat(t.priceNative)>0&&(t.priceNative=(1/parseFloat(t.priceNative)).toString())}const n=t.address||t.baseToken?.address,a=t.pairAddress,o=t.symbol||t.baseToken?.symbol||"4MEME",s=t.name||t.baseToken?.name||"Four.meme Token",l=t.priceNative||"0",r=t.baseToken?.decimals||18;document.getElementById("chain-detected").textContent="BSC · Four.meme",document.getElementById("chain-detected").style.display="block",document.getElementById("chain-detected").style.color="var(--accent)",document.getElementById("token-name").textContent=`${o} - ${s}`,document.getElementById("token-name").style.display="block",document.getElementById("hidden-pair-address").value=a||n,document.getElementById("hidden-base-token-address").value=n,document.getElementById("hidden-quote-token-address").value=t.quoteToken?.address||"0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c",document.getElementById("hidden-price-native").value=l,document.getElementById("hidden-token-decimals").value=r,state.currentToken=t.baseToken||{address:n,symbol:o,name:s,decimals:r},state.currentQuoteToken=t.quoteToken||{address:"0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c",symbol:"WBNB",name:"Wrapped BNB",decimals:18},state.currentDexId="fourmeme",state.currentDexVersion=null,state.isFourMeme=!0,state.currentPairData=t,updateAiButtonVisibility();const d=document.getElementById("btn-expand-contract");if(d){const e=d.querySelector("span:last-child");e&&(e.innerHTML=`<strong style="color: var(--accent);">${escapeHtml(o)}</strong> · ${escapeHtml(n.substring(0,8))}...`),d.classList.add("expanded")}const i=document.getElementById("buy-amount"),c=parseFloat(document.getElementById("slippage").value)||5;!i.value&&state.settings.buyAmount&&(i.value=state.settings.buyAmount),i.value||(i.value="0.01");const u=parseFloat(i.value)||0;if(u>0&&parseFloat(l)>0){const e=dexscreener.calculateBuyOutput(u,l,c),t=parseFloat(parseFloat(e.expectedAmount).toFixed(0)).toLocaleString();document.getElementById("buy-expected").textContent=`≈ ${t} ${o}`,document.getElementById("buy-preview").style.display="block"}else document.getElementById("buy-expected").textContent=`≈ ? ${o}`,document.getElementById("buy-preview").style.display="block";clearError("error-buy"),clearError("error-sell"),state.selectedWallet&&n&&fetchAndDisplayTokenBalance(n,e)}catch(e){document.getElementById("chain-detected").textContent=`Error: ${e.message}`,document.getElementById("chain-detected").style.display="block",document.getElementById("chain-detected").style.color="var(--error)"}}function scrapeTokenInfoFromPage(){return window.lastScrapedTokenInfo?window.lastScrapedTokenInfo:null}async function handleContractAddressChange(e,t){try{document.getElementById("chain-detected").textContent="Fetching...",document.getElementById("chain-detected").style.display="block";const n=await dexscreener.fetchPairInfo(e,t);let a=n.baseToken;const o=n.quoteToken;let s=n.priceNative,l=n.dexId;const r=n.labels,d=r&&r.length>0?r[0]:"v2",i="bsc"===e&&dexscreener.isFourMemeToken(a.address),c=l&&"fourmeme"!==l&&"unknown"!==l,u=n.isFourMeme||!c&&i;if(u){l="fourmeme";const e=scrapeTokenInfoFromPage();if(e){const t=["WBNB","WETH","WMATIC","WAVAX","WSOL"].includes(e.symbol?.toUpperCase());e.symbol&&"4MEME"!==e.symbol&&!t&&(a={...a,symbol:e.symbol,name:e.name||e.symbol}),e.price&&(s=e.price)}document.getElementById("chain-detected").textContent="BSC · Four.meme",document.getElementById("chain-detected").style.color="var(--accent)"}else i&&(document.getElementById("chain-detected").textContent=`BSC · ${l} ${d}`,document.getElementById("chain-detected").style.color="var(--accent)");document.getElementById("token-name").textContent=`${a.symbol} - ${a.name}`,document.getElementById("token-name").style.display="block",u||(document.getElementById("chain-detected").textContent=`Chain: ${e.toUpperCase()}`),document.getElementById("chain-detected").style.display="block",document.getElementById("hidden-pair-address").value=n.pairAddress||a.address,document.getElementById("hidden-base-token-address").value=a.address,document.getElementById("hidden-quote-token-address").value=o.address,document.getElementById("hidden-price-native").value=s||"0",document.getElementById("hidden-token-decimals").value=a.decimals||18,state.currentToken=a,state.currentQuoteToken=o,state.currentDexId=l,state.currentDexVersion=d,state.currentLabels=r||[],state.isFourMeme=u,state.currentPairData=n,updateAiButtonVisibility();const m=document.getElementById("btn-expand-contract");if(m){const e=m.querySelector("span:last-child");e&&(e.innerHTML=`<strong style="color: var(--accent);">${escapeHtml(a.symbol)}</strong> · ${escapeHtml(t.substring(0,8))}...`),m.classList.add("expanded")}const y=document.getElementById("buy-amount"),p=parseFloat(document.getElementById("slippage").value)||1;!y.value&&state.settings.buyAmount&&(y.value=state.settings.buyAmount),y.value||(y.value="0.1");const g=parseFloat(y.value)||0;if(g>0){const e=dexscreener.calculateBuyOutput(g,s,p),t=parseFloat(parseFloat(e.expectedAmount).toFixed(0)).toLocaleString();document.getElementById("buy-expected").textContent=`≈ ${t} ${a.symbol}`,document.getElementById("buy-preview").style.display="block"}clearError("error-buy"),clearError("error-sell"),state.selectedWallet&&a.address&&fetchAndDisplayTokenBalance(a.address,e)}catch(e){document.getElementById("chain-detected").textContent=`Error: ${e.message}`,document.getElementById("chain-detected").style.display="block",document.getElementById("chain-detected").style.color="var(--error)"}}async function executeBuyTrade(){const e=document.getElementById("hidden-base-token-address").value||document.getElementById("contract-address").value,t=document.getElementById("hidden-pair-address").value,n=Number.parseFloat(document.getElementById("buy-amount").value),a=Number.parseFloat(document.getElementById("slippage").value)||5,o=state.selectedChain||"ethereum";if(!state.selectedWallet)return void showError("error-buy","Please select a wallet");if(!e)return void showError("error-buy","No token selected");const s="solana"===o,l=e.startsWith("0x");if(s&&l)return void showError("error-buy","Invalid token address. Please refresh the page.");if(!s&&!l)return void showError("error-buy","Invalid token address. Please refresh the page.");if(!n||n<=0)return void showError("error-buy","Enter buy amount");const r=document.getElementById("btn-buy"),d=r.innerHTML;try{clearError("error-buy"),r.innerHTML='<span class="spinner"></span>',r.disabled=!0;const s=await Storage.get("password");if(!s)throw new Error("No password found. Please login again.");const l=getGasSettingsForChain(o),i={walletId:state.selectedWallet._id,chain:o,tokenAddress:e,pairAddress:t,amountIn:n.toString(),slippage:a,password:s,tokenSymbol:state.currentToken?.symbol||"???",tokenDecimals:state.currentToken?.decimals||("solana"===o?9:18),dexId:state.currentDexId,dexVersion:state.currentDexVersion,labels:state.currentLabels||[],quoteToken:state.currentQuoteToken?{address:state.currentQuoteToken.address,symbol:state.currentQuoteToken.symbol}:null,approveAfterBuy:state.settings.approveAfterBuy||!1,gasSettings:l},c=await api.executeBuy(i);if(!c.success)throw new Error(c.message||"Failed to execute buy");r.innerHTML='<svg class="checkmark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20,6 9,17 4,12"/></svg>',r.style.background="linear-gradient(135deg, #00ff88, #00cc6a)";const u=getExplorerUrl(o,c.txHash);showToast(`Buy successful! TX: ${c.txHash?.substring(0,10)}...`,"success",u);const m=document.getElementById("hidden-base-token-address").value;if(m&&state.selectedWallet){[3e3,6e3,12e3].forEach(e=>{setTimeout(async()=>{await fetchAndDisplayTokenBalance(m,o),refreshBalances()},e)})}setTimeout(()=>{r.innerHTML=d,r.style.background="",r.disabled=!1},3e3)}catch(e){showError("error-buy",e.message),r.innerHTML=d,r.style.background="",r.disabled=!1}}function getRpcUrl(e){const t={ethereum:"https://eth.llamarpc.com",base:"https://mainnet.base.org",arbitrum:"https://arb1.arbitrum.io/rpc",polygon:"https://polygon-rpc.com",avalanche:"https://api.avax.network/ext/bc/C/rpc",bsc:"https://bsc-dataseed.binance.org"};return t[e]||t.ethereum}async function getWalletPrivateKey(e){try{const t=await Storage.getWallet(e);if(!t||!t.encryptedKey)return null;const n=state.password||await Storage.get("password");if(!n)return null;return await Crypto.decrypt(t.encryptedKey,n)}catch(e){return null}}async function executeSellTrade(){const e=document.getElementById("hidden-base-token-address").value||document.getElementById("contract-address").value,t=document.getElementById("hidden-pair-address").value,n=Number.parseFloat(document.getElementById("sell-percent").value),a=Number.parseFloat(document.getElementById("slippage").value)||5,o=state.selectedChain||"ethereum";if(!state.selectedWallet)return void showError("error-sell","Please select a wallet");if(!e)return void showError("error-sell","No token selected");const s="solana"===o,l=e.startsWith("0x");if(s&&l)return void showError("error-sell","Invalid token address. Please refresh the page.");if(!s&&!l)return void showError("error-sell","Invalid token address. Please refresh the page.");if(!n||n<=0||n>100)return void showError("error-sell","Enter sell percentage (1-100)");const r=document.getElementById("btn-sell"),d=r.innerHTML;try{clearError("error-sell"),r.innerHTML='<span class="spinner"></span>',r.disabled=!0;const s=await Storage.get("password");if(!s)throw new Error("No password found. Please login again.");const l=getGasSettingsForChain(o),i={walletId:state.selectedWallet._id,chain:o,tokenAddress:e,pairAddress:t,sellPercent:n,slippage:a,password:s,tokenSymbol:state.currentToken?.symbol||"???",dexId:state.currentDexId,dexVersion:state.currentDexVersion,labels:state.currentLabels||[],quoteToken:state.currentQuoteToken?{address:state.currentQuoteToken.address,symbol:state.currentQuoteToken.symbol}:null,gasSettings:l},c=await api.executeSell(i);if(!c.success)throw new Error(c.message||"Failed to execute sell");r.innerHTML='<svg class="checkmark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20,6 9,17 4,12"/></svg>',r.style.background="linear-gradient(135deg, #ff6b6b, #ee5a5a)";const u=c.sold?`Sold ${parseFloat(c.sold.amount).toFixed(4)} ${c.sold.symbol}`:"",m=c.output?` → ${parseFloat(c.output.amount).toFixed(6)} ${c.output.symbol}`:"",y=getExplorerUrl(o,c.txHash);showToast(`${u}${m} TX: ${c.txHash?.substring(0,10)}...`,"success",y);[2e3,5e3,1e4].forEach(t=>{setTimeout(async()=>{await fetchAndDisplayTokenBalance(e,o),refreshBalances()},t)}),setTimeout(()=>{r.innerHTML=d,r.style.background="",r.disabled=!1},3e3)}catch(e){showError("error-sell",e.message),r.innerHTML=d,r.style.background="",r.disabled=!1}}async function handleBuyPreview(e){e.preventDefault(),await executeBuyTrade()}async function handleSellPreview(e){e.preventDefault(),await executeSellTrade()}async function handleSaveSettings(){try{clearError("error-settings");const e=document.getElementById("setting-buy-amount").value||"0.1",t=document.getElementById("setting-slippage").value||"1",n=document.getElementById("setting-panel-transparency"),a=n?.value?Number.parseInt(n.value):100,o=Math.max(20,Math.min(100,a))/100,s=document.getElementById("setting-approve-after-buy")?.checked||!1,l=[];for(let e=1;e<=8;e++){const t=document.getElementById(`setting-buy-btn-${e}`);l.push(t?.value||["0.1","0.5","1","2","3","4","5","6"][e-1])}const r=[];for(let e=1;e<=4;e++){const t=document.getElementById(`setting-sell-btn-${e}`);r.push(t?.value||["10","25","50","100"][e-1])}state.settings={buyAmount:e,slippage:t,panelTransparency:o,buyButtons:l,sellButtons:r,approveAfterBuy:s},await Storage.set("settings",state.settings),window.parent!==window&&(window.parent.postMessage({type:"UPDATE_OPACITY",opacity:o},"*"),window.parent.postMessage({type:"UPDATE_SETTINGS",settings:state.settings},"*")),window.postMessage({type:"UPDATE_SETTINGS",settings:state.settings},"*"),document.getElementById("buy-amount").value=e,document.getElementById("slippage").value=t,applyButtonSettings(),showToast("Settings saved!"),show("dashboard")}catch(e){showError("error-settings",e.message)}}async function load2FAStatus(){try{const e=await api.get2FAStatus();state.twoFAStatus=e;const t=document.getElementById("twofa-status"),n=document.getElementById("btn-setup-2fa"),a=document.getElementById("btn-disable-2fa");e.enabled||e.googleAuthEnabled?(t.innerHTML='\n        <div style="padding: 10px; background: #22543d; color: #86efac; border-radius: 4px; margin-bottom: 10px;">\n          <strong>✅ 2FA is ENABLED</strong>\n          <p style="margin: 5px 0 0 0; font-size: 12px;">Google Authenticator is active on your account</p>\n        </div>\n      ',n.style.display="none",a.style.display="block"):(t.innerHTML='\n        <div style="padding: 10px; background: rgba(124, 45, 18, 0.3); border: 1px solid #7c2d12; border-radius: 4px; margin-bottom: 10px;">\n          <strong>⚠️ 2FA is DISABLED</strong>\n          <p style="margin: 5px 0 0 0; font-size: 12px; color: var(--text-secondary);">Add an extra layer of security to your account</p>\n        </div>\n      ',n.style.display="block",a.style.display="none")}catch(e){document.getElementById("twofa-status").innerHTML='<p style="color: #f87171; font-size: 12px;">⚠️ Unable to load 2FA status</p>'}}async function handle2FASetup(){try{clearError("error-settings");const e=await api.setup2FA();if(!e.qrCode||!e.secret)throw new Error("Failed to generate QR code");show2FAQRModal(e.secret,e.qrCode,e.manualEntry)}catch(e){showError("error-settings","Failed to setup 2FA: "+e.message)}}function show2FAQRModal(e,t,n){const a=document.createElement("div");a.id="twofa-qr-modal",a.style.cssText="\n    position: fixed;\n    top: 0;\n    left: 0;\n    right: 0;\n    bottom: 0;\n    background: rgba(0,0,0,0.8);\n    display: flex;\n    align-items: center;\n    justify-content: center;\n    z-index: 1000;\n  ",a.innerHTML=`\n    <div style="background: #1a202c; border: 1px solid #2d3748; border-radius: 8px; padding: 20px; max-width: 400px; color: #e2e8f0;">\n      <h3 style="margin-top: 0;">Enable Google Authenticator</h3>\n\n      <div style="text-align: center; margin: 20px 0;">\n        <img src="${escapeAttr(t)}" style="width: 200px; height: 200px; border: 2px solid #4a5568; padding: 10px; background: white;">\n      </div>\n\n      <p style="font-size: 12px; color: #a0aec0; margin: 15px 0;">\n        <strong>Steps:</strong><br>\n        1. Open Google Authenticator app<br>\n        2. Scan QR code above<br>\n        3. Enter 6-digit code below\n      </p>\n\n      <div style="background: #2d3748; padding: 10px; border-radius: 4px; margin: 10px 0; font-family: monospace; font-size: 12px; word-break: break-all; color: #cbd5e0;">\n        Secret (backup): ${escapeHtml(e)}\n      </div>\n\n      <form id="form-2fa-verify" style="margin-top: 15px;">\n        <input type="text" id="twofa-qr-code" placeholder="000000" maxlength="6" inputmode="numeric"\n               style="width: 100%; padding: 8px; margin-bottom: 10px; background: #2d3748; border: 1px solid #4a5568; color: #e2e8f0; border-radius: 4px;">\n        <button type="submit" class="btn-primary" style="width: 100%; margin-bottom: 10px;">Verify & Enable</button>\n        <button type="button" id="btn-cancel-2fa" class="btn-secondary" style="width: 100%;">Cancel</button>\n      </form>\n\n      <div id="error-2fa-setup" class="error" style="margin-top: 10px;"></div>\n    </div>\n  `,document.body.appendChild(a),state.pendingTwoFASecret=e,document.getElementById("form-2fa-verify").addEventListener("submit",t=>{t.preventDefault();const n=document.getElementById("twofa-qr-code").value;verify2FASetup(e,n)}),document.getElementById("btn-cancel-2fa").addEventListener("click",()=>{document.body.removeChild(document.getElementById("twofa-qr-modal")),state.pendingTwoFASecret=null})}async function verify2FASetup(e,t){try{if(document.getElementById("error-2fa-setup").textContent="",!t||6!==t.length)throw new Error("Code must be 6 digits");await api.confirmGoogleAuth(e,t);const n=document.getElementById("twofa-qr-modal");document.body.removeChild(n),await load2FAStatus(),showToast("2FA enabled!")}catch(e){const t=document.getElementById("error-2fa-setup");t.textContent="❌ "+e.message,t.style.color="#f87171"}}async function handle2FADisable(){const e=prompt("Enter your password to disable 2FA:");if(e)try{clearError("error-settings");await api.disable2FA(e);await load2FAStatus(),showToast("2FA disabled")}catch(e){showError("error-settings","Failed to disable 2FA: "+e.message)}}document.addEventListener("DOMContentLoaded",async()=>{attachListeners(),await initApp()});let adminSelectedUser=null;function checkAdminAccess(){const e=document.getElementById("admin-settings-section"),t=document.getElementById("admin-role-section"),n=state.user?.role,a=state.user?.isAdmin||"admin"===n||"superadmin"===n,o=state.user?.isSuperAdmin||"superadmin"===n;a?(e&&(e.style.display="block"),t&&o&&(t.style.display="block")):e&&(e.style.display="none")}async function loadAdminPanel(){clearError("error-admin"),await Promise.all([loadAdminStats(),loadExemptUsers()])}async function loadAdminStats(){try{const e=await api.adminGetFeeStats();if(e.success){const t=e.stats||e;document.getElementById("stat-total-trades").textContent=t.totalTrades||0,document.getElementById("stat-total-volume").textContent="$"+(t.totalVolume||0).toFixed(2),document.getElementById("stat-total-fees").textContent="$"+(t.totalFeesPaid||0).toFixed(4),document.getElementById("stat-exempt-users").textContent=t.exemptUsers||0}}catch(e){showError("error-admin","Failed to load stats: "+e.message)}}async function loadExemptUsers(){const e=document.getElementById("admin-exempt-list");if(e){e.innerHTML='<p class="loading">Loading...</p>';try{const t=await api.adminGetExemptUsers();t.success&&t.users?.length>0?e.innerHTML=t.users.map(e=>`\n        <div class="exempt-item" data-id="${escapeAttr(e._id)}">\n          <div>\n            <span class="email">${escapeHtml(e.email)}</span>\n            ${e.trading?.feeExemptReason?`<span class="reason">${escapeHtml(e.trading.feeExemptReason)}</span>`:""}\n          </div>\n        </div>\n      `).join(""):e.innerHTML='<p class="loading">No exempt users</p>'}catch(t){e.innerHTML='<p class="loading">Failed to load</p>'}}}async function adminSearchUsers(){const e=document.getElementById("admin-user-search")?.value?.trim();if(!e)return;const t=document.getElementById("admin-search-results");if(t){t.innerHTML='<p class="loading">Searching...</p>';try{const n=await api.adminSearchUsers(e);n.success&&n.users?.length>0?(t.innerHTML=n.users.map(e=>`\n        <div class="search-result-item" data-id="${escapeAttr(e._id)}" data-email="${escapeAttr(e.email)}">\n          <span class="email">${escapeHtml(e.email)}</span>\n          <span class="role">${escapeHtml(e.role||"user")}</span>\n        </div>\n      `).join(""),t.querySelectorAll(".search-result-item").forEach(e=>{e.addEventListener("click",()=>selectAdminUser(e.dataset.id))})):t.innerHTML='<p class="loading">No users found</p>'}catch(e){t.innerHTML='<p class="loading">Search failed</p>'}}}async function selectAdminUser(e){try{const t=await api.adminGetUserFee(e);if(t.success&&t.user){adminSelectedUser=t.user;const e=document.getElementById("admin-user-details");e&&(e.style.display="block"),document.getElementById("admin-user-email").textContent=t.user.email||"-",document.getElementById("admin-user-id").textContent=t.user._id||"-",document.getElementById("admin-user-role").textContent=t.user.role||"user",document.getElementById("admin-user-exempt").textContent=t.user.feeExempt?"Yes":"No",document.getElementById("admin-user-fee").textContent=t.user.customFeePercent?`${t.user.customFeePercent}%`:"Default (0.2%)",document.getElementById("admin-user-trades").textContent=t.user.totalTrades||0,document.getElementById("admin-exempt-select").value=t.user.feeExempt?"true":"false",document.getElementById("admin-custom-fee").value=t.user.customFeePercent||"",document.getElementById("admin-role-select").value=t.user.role||"user"}else showError("error-admin","User data not found in response")}catch(e){showError("error-admin","Failed to load user: "+e.message)}}async function adminSetExempt(){if(!adminSelectedUser)return void showError("error-admin","No user selected");const e="true"===document.getElementById("admin-exempt-select").value,t=document.getElementById("admin-exempt-reason").value;try{const n=await api.adminSetFeeExempt(adminSelectedUser._id,e,t);if(!n.success)throw new Error(n.message);showToast("Fee exemption "+(e?"enabled":"disabled")),await selectAdminUser(adminSelectedUser._id),await loadExemptUsers()}catch(e){showError("error-admin",e.message)}}async function adminSetCustomFee(){if(!adminSelectedUser)return void showError("error-admin","No user selected");const e=parseFloat(document.getElementById("admin-custom-fee").value);if(isNaN(e)||e<0||e>10)showError("error-admin","Fee must be between 0 and 10%");else try{const t=await api.adminSetCustomFee(adminSelectedUser._id,e);if(!t.success)throw new Error(t.message);showToast(`Custom fee set to ${e}%`),await selectAdminUser(adminSelectedUser._id)}catch(e){showError("error-admin",e.message)}}async function adminResetFee(){if(adminSelectedUser)try{const e=await api.adminSetCustomFee(adminSelectedUser._id,null);if(!e.success)throw new Error(e.message);showToast("Fee reset to default"),await selectAdminUser(adminSelectedUser._id)}catch(e){showError("error-admin",e.message)}else showError("error-admin","No user selected")}async function adminSetRole(){if(!adminSelectedUser)return void showError("error-admin","No user selected");if(!(state.user?.isSuperAdmin||"superadmin"===state.user?.role))return void showError("error-admin","Only superadmin can change roles");const e=document.getElementById("admin-role-select").value;try{const t=await api.adminSetUserRole(adminSelectedUser._id,e);if(!t.success)throw new Error(t.message);showToast(`Role set to ${e}`),await selectAdminUser(adminSelectedUser._id)}catch(e){showError("error-admin",e.message)}}let portfolioState={items:[],page:1,limit:10,hasMore:!1,chain:"",searchQuery:"",isLoading:!1,activeTab:"holdings"},historyState={items:[],offset:0,limit:15,hasMore:!1,chain:"",type:"",isLoading:!1};function initPortfolioListeners(){document.getElementById("btn-portfolio")?.addEventListener("click",()=>{show("portfolio"),"holdings"===portfolioState.activeTab?loadPortfolio(!0):loadHistory(!0)}),document.getElementById("btn-back-portfolio")?.addEventListener("click",async()=>{show("dashboard");const e=document.getElementById("hidden-base-token-address")?.value,t=document.getElementById("chain-select")?.value;e&&t&&state.selectedWallet&&await fetchAndDisplayTokenBalance(e,t)}),document.querySelectorAll(".portfolio-tab").forEach(e=>{e.addEventListener("click",()=>{switchPortfolioTab(e.dataset.tab)})}),document.getElementById("portfolio-chain")?.addEventListener("change",()=>{portfolioState.chain=document.getElementById("portfolio-chain").value,loadPortfolio(!0)});let e=null;document.getElementById("portfolio-search")?.addEventListener("input",t=>{clearTimeout(e),e=setTimeout(()=>{portfolioState.searchQuery=t.target.value.trim(),loadPortfolio(!0)},300)}),document.getElementById("btn-refresh-portfolio")?.addEventListener("click",()=>loadPortfolio(!0)),document.getElementById("btn-load-more")?.addEventListener("click",loadMorePortfolio),document.getElementById("history-chain")?.addEventListener("change",()=>{historyState.chain=document.getElementById("history-chain").value,loadHistory(!0)}),document.getElementById("history-type")?.addEventListener("change",()=>{historyState.type=document.getElementById("history-type").value,loadHistory(!0)}),document.getElementById("btn-refresh-history")?.addEventListener("click",()=>loadHistory(!0)),document.getElementById("btn-load-more-history")?.addEventListener("click",loadMoreHistory),document.getElementById("btn-clear-history")?.addEventListener("click",clearHistory),document.getElementById("btn-export-pdf")?.addEventListener("click",openPdfExportModal),document.getElementById("btn-cancel-export")?.addEventListener("click",closePdfExportModal),document.getElementById("pdf-export-backdrop")?.addEventListener("click",closePdfExportModal),document.getElementById("btn-generate-pdf")?.addEventListener("click",generatePdfReport)}function switchPortfolioTab(e){portfolioState.activeTab=e,document.querySelectorAll(".portfolio-tab").forEach(t=>{t.classList.toggle("active",t.dataset.tab===e)}),document.querySelectorAll(".tab-content").forEach(t=>{t.classList.toggle("active",t.id===`tab-${e}`)}),"holdings"===e?loadPortfolio(!0):"history"===e&&loadHistory(!0)}async function loadPortfolio(e=!1){if(portfolioState.isLoading)return;e&&(portfolioState.page=1,portfolioState.items=[]),portfolioState.isLoading=!0;const t=document.getElementById("portfolio-list"),n=document.getElementById("btn-load-more");e&&(t.innerHTML='<div class="portfolio-loading">Loading...</div>');try{let t;if(t=portfolioState.searchQuery?await api.searchPortfolio(portfolioState.searchQuery,portfolioState.chain||null,null):await api.getPortfolio(portfolioState.chain||null,null,portfolioState.page,portfolioState.limit),!t.success)throw new Error(t.message||"Failed to load portfolio");{const a=t.holdings||[];portfolioState.items=e?a:[...portfolioState.items,...a],portfolioState.hasMore=t.pagination?.hasMore||!1;const o=t.pagination?.total||portfolioState.items.length;document.getElementById("portfolio-count").textContent=`${o} token${1!==o?"s":""}`,renderPortfolioItems(),n.style.display=portfolioState.hasMore?"block":"none"}}catch(e){t.innerHTML=`<div class="portfolio-empty">Failed to load: ${escapeHtml(e.message)}</div>`}finally{portfolioState.isLoading=!1}}async function loadMorePortfolio(){portfolioState.hasMore&&!portfolioState.isLoading&&(portfolioState.page++,await loadPortfolio(!1))}function renderPortfolioItems(){const e=document.getElementById("portfolio-list");0!==portfolioState.items.length?(e.innerHTML=portfolioState.items.map(e=>{const t=e.tokenSymbol||"TOKEN",n=parseFloat(e.balanceFormatted||0).toFixed(4),a=e.chain||"unknown",o=t.substring(0,3).toUpperCase();return`\n      <div class="portfolio-item" data-id="${escapeAttr(e._id)}" data-token="${escapeAttr(e.tokenAddress)}" data-chain="${escapeAttr(a)}" data-pair="${escapeAttr(e.pairAddress||"")}" data-dex="${escapeAttr(e.dexId||"")}" data-version="${escapeAttr(e.dexVersion||"")}" data-symbol="${escapeAttr(t)}">\n        <div class="token-icon">${escapeHtml(o)}</div>\n        <div class="token-info">\n          <div class="token-symbol">${escapeHtml(t)}</div>\n          <div class="token-balance">${escapeHtml(n)}</div>\n        </div>\n        <span class="token-chain">${escapeHtml(a.substring(0,3))}</span>\n        <div class="token-actions">\n          <button class="action-btn-small sell" title="Quick sell 100% of your balance" data-action="quicksell">⚡100</button>\n          <button class="action-btn-small" title="DexScreener" data-action="dex">\n            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><polyline points="15,3 21,3 21,9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>\n          </button>\n          <button class="action-btn-small" title="GMGN" data-action="gmgn">\n            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>\n          </button>\n          <button class="action-btn-small delete" title="Remove from portfolio" data-action="delete">\n            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg>\n          </button>\n        </div>\n      </div>\n    `}).join(""),e.querySelectorAll(".portfolio-item").forEach(e=>{const t=e.dataset.id,n=e.dataset.token,a=e.dataset.chain,o=e.dataset.pair,s=e.dataset.dex,l=e.dataset.version,r=e.dataset.symbol;e.querySelectorAll(".action-btn-small").forEach(d=>{d.addEventListener("click",i=>{i.stopPropagation();handlePortfolioAction(d.dataset.action,{holdingId:t,tokenAddress:n,chain:a,pairAddress:o,dexId:s,dexVersion:l,tokenSymbol:r,btn:d,itemEl:e})})}),e.addEventListener("click",()=>{selectPortfolioToken({tokenAddress:n,chain:a,pairAddress:o,dexId:s,dexVersion:l})})})):e.innerHTML='<div class="portfolio-empty">No tokens found</div>'}function handlePortfolioAction(e,t){const{holdingId:n,tokenAddress:a,chain:o,pairAddress:s,dexId:l,dexVersion:r,tokenSymbol:d,btn:i,itemEl:c}=t;switch(e){case"quicksell":executeQuickSell(t);break;case"dex":const e=s?`https://dexscreener.com/${o}/${s}`:`https://dexscreener.com/search?q=${a}`;window.open(e,"_blank");break;case"gmgn":const l=`https://gmgn.ai/${getGmgnChainName(o)}/token/${a}`;window.open(l,"_blank");break;case"delete":deleteHolding(n,d,c)}}async function deleteHolding(e,t,n){if(!e)return void showToast("Cannot delete: missing holding ID","error");if(confirm(`Remove ${t||"this token"} from your portfolio?`))try{const a=await api.deleteHolding(e);if(a.success){n.remove(),portfolioState.items=portfolioState.items.filter(t=>t._id!==e);const a=portfolioState.items.length;document.getElementById("portfolio-count").textContent=`${a} token${1!==a?"s":""}`,showToast(`${t||"Token"} removed from portfolio`)}else showToast(a.message||"Failed to delete","error")}catch(e){showToast(`Error: ${e.message}`,"error")}}async function executeQuickSell(e){const{tokenAddress:t,chain:n,pairAddress:a,dexId:o,dexVersion:s,tokenSymbol:l,btn:r,itemEl:d}=e;if(!state.selectedWallet)return void showToast("Please select a wallet first","error");const i=await Storage.get("password");if(!i)return void showToast("Please login again","error");const c=parseFloat(state.settings?.slippage)||5,u=r.textContent;r.innerHTML='<span class="spinner"></span>',r.disabled=!0;try{const e=await api.executeSell({walletId:state.selectedWallet._id,chain:n,tokenAddress:t,pairAddress:a,sellPercent:100,slippage:c,password:i,tokenSymbol:l||"???",dexId:o,dexVersion:s,quoteToken:null});if(!e.success)throw new Error(e.message||"Sell failed");r.innerHTML="✓",r.style.background="var(--success)",r.style.color="#000";const d=e.sold?`Sold ${parseFloat(e.sold.amount).toFixed(4)} ${e.sold.symbol}`:"Sold",u=getExplorerUrl(n,e.txHash);showToast(`${d} TX: ${e.txHash?.substring(0,10)}...`,"success",u);const m=document.getElementById("hidden-base-token-address")?.value;if(m&&m.toLowerCase()===t.toLowerCase()){state.currentTokenBalance=0;const e=document.getElementById("token-balance");e&&(e.textContent=`0 ${l}`);const t=document.getElementById("token-balance-value");t&&(t.textContent="0"),updateSellButtonsState(0)}refreshBalances();[3e3,8e3,15e3].forEach(e=>{setTimeout(()=>{loadPortfolio(!0),refreshBalances()},e)})}catch(e){showToast(e.message,"error"),r.textContent=u,r.disabled=!1}}function getGmgnChainName(e){return{ethereum:"eth",base:"base",arbitrum:"arb",polygon:"matic",avalanche:"avax",bsc:"bsc",solana:"sol"}[e]||e}async function selectPortfolioToken(e){const{tokenAddress:t,chain:n,pairAddress:a,dexId:o,dexVersion:s}=e,l=getChainType(n);await autoSelectWalletForChain(n,l);const r=document.getElementById("select-chain");if(r){r.value=n,state.selectedChain=n,Storage.set("selectedChain",n);const e=document.getElementById("solana-api-notice");e&&(e.style.display="solana"===n?"flex":"none")}const d=a||t;d&&await handleContractAddressChange(n,d),o&&(state.currentDexId=o),s&&(state.currentDexVersion=s),show("dashboard")}async function loadHistory(e=!1){if(historyState.isLoading)return;e&&(historyState.offset=0,historyState.items=[]),historyState.isLoading=!0;const t=document.getElementById("history-list"),n=document.getElementById("btn-load-more-history");e&&(t.innerHTML='<div class="portfolio-loading">Loading...</div>');try{const t=await api.getTxHistory(null,historyState.chain||null,historyState.limit,historyState.offset,historyState.type||null);if(!t.success)throw new Error(t.message||"Failed to load history");{let a=t.transactions||[];historyState.items=e?a:[...historyState.items,...a],historyState.hasMore=t.pagination?.hasMore||!1;const o=t.pagination?.total||historyState.items.length;document.getElementById("history-count").textContent=`${o} transaction${1!==o?"s":""}`;const s=document.getElementById("btn-clear-history");if(s){const e=state.user?.role,t=state.user?.isAdmin||state.user?.isSuperAdmin||"admin"===e||"superadmin"===e;s.style.display=t?"inline-block":"none"}renderHistoryItems(),n.style.display=historyState.hasMore?"block":"none"}}catch(e){t.innerHTML=`<div class="portfolio-empty">Failed to load: ${escapeHtml(e.message)}</div>`}finally{historyState.isLoading=!1}}async function loadMoreHistory(){historyState.hasMore&&!historyState.isLoading&&(historyState.offset+=historyState.limit,await loadHistory(!1))}async function clearHistory(){const e=state.user?.role;if(!(state.user?.isAdmin||state.user?.isSuperAdmin||"admin"===e||"superadmin"===e))return void showToast("Only admins can clear history","error");if(!confirm("Are you sure you want to clear all transaction history? This cannot be undone."))return;const t=document.getElementById("btn-clear-history"),n=t.textContent;t.disabled=!0,t.textContent="...";try{const e=await api.clearTxHistory();if(!e.success)throw new Error(e.message||"Failed to clear history");showToast(`Cleared ${e.deletedCount} transactions`,"success"),historyState.items=[],historyState.offset=0,renderHistoryItems(),document.getElementById("history-count").textContent="0 transactions"}catch(e){showToast(e.message,"error")}finally{t.disabled=!1,t.textContent=n}}function openPdfExportModal(){const e=document.getElementById("export-wallet");e.innerHTML='<option value="">All Wallets</option>',state.wallets&&state.wallets.length>0&&(state.wallets.forEach(t=>{const n=document.createElement("option");n.value=t._id,n.textContent=`${t.name} (${t.address.substring(0,6)}...${t.address.slice(-4)})`,e.appendChild(n)}),state.selectedWallet&&(e.value=state.selectedWallet._id)),document.getElementById("export-chain").value=historyState.chain||"",document.getElementById("export-type").value=historyState.type||"",document.getElementById("modal-pdf-export").style.display="flex"}function closePdfExportModal(){document.getElementById("modal-pdf-export").style.display="none",document.getElementById("export-status").style.display="none"}async function generatePdfReport(){const e=document.getElementById("export-wallet").value||null,t=document.getElementById("export-chain").value||null,n=document.getElementById("export-timeframe").value,a=document.getElementById("export-type").value||null,o=document.getElementById("export-include-chart").checked,s=document.getElementById("export-include-insights").checked,l=document.getElementById("export-status"),r=document.getElementById("btn-generate-pdf");l.style.display="flex",r.disabled=!0;try{const l=await api.generateTradingReport({walletId:e,chain:t,timeframe:n,type:a,includeChart:o,includeInsights:s});if(!l.success||!l.html)throw new Error(l.message||"Failed to generate report");{const e=new Blob([l.html],{type:"text/html;charset=utf-8"}),t=URL.createObjectURL(e);chrome&&chrome.tabs&&chrome.tabs.create?chrome.tabs.create({url:t},()=>{setTimeout(()=>URL.revokeObjectURL(t),3e5)}):(window.open(t,"_blank"),setTimeout(()=>URL.revokeObjectURL(t),3e5)),showToast("Report opened - press Ctrl+P to print/save as PDF"),closePdfExportModal()}}catch(e){showToast(`Error: ${e.message}`,"error")}finally{l.style.display="none",r.disabled=!1}}function renderHistoryItems(){const e=document.getElementById("history-list");0!==historyState.items.length?(e.innerHTML=historyState.items.map(e=>{const t=e.type||"swap",n=t.toUpperCase(),a=e.tokenSymbol||"Unknown",o=e.nativeSymbol||getNativeSymbol(e.chain)||"ETH",s=e.chain||"ethereum",l=e.status||"pending",r=formatTimeAgo(e.timestamp||e.createdAt);let d="";if("buy"===t){const t=parseFloat(e.amountInFormatted)||0,n=parseFloat(e.amountOutFormatted)||0;d=`<span class="in">-${t.toFixed(6)} ${escapeHtml(o)}</span> <span class="arrow">→</span> <span class="out">+${n.toFixed(2)} ${escapeHtml(a)}</span>`}else if("sell"===t){const t=parseFloat(e.amountInFormatted)||0,n=parseFloat(e.amountOutFormatted)||0;d=`<span class="in">-${t.toFixed(4)} ${escapeHtml(a)}</span> <span class="arrow">→</span> <span class="out">+${n.toFixed(6)} ${escapeHtml(o)}</span>`}else d=`${escapeHtml(e.amountInFormatted||"0")}`;return`\n      <div class="history-item" data-hash="${escapeAttr(e.txHash)}" data-url="${escapeAttr(e.explorerUrl||"")}">\n        <div class="tx-type ${escapeAttr(t)}">${escapeHtml(n)}</div>\n        <div class="tx-info">\n          <div class="tx-token">${escapeHtml(a)}</div>\n          <div class="tx-amounts">${d}</div>\n        </div>\n        <div class="tx-meta">\n          <span class="tx-chain">${escapeHtml(s.substring(0,3))}</span>\n          <span class="tx-time">${escapeHtml(r)}</span>\n          <span class="tx-status ${escapeAttr(l)}">${escapeHtml(l)}</span>\n        </div>\n        <button class="tx-link" title="View on Explorer">\n          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><polyline points="15,3 21,3 21,9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>\n        </button>\n      </div>\n    `}).join(""),e.querySelectorAll(".history-item").forEach(e=>{const t=e.dataset.url;e.querySelector(".tx-link")?.addEventListener("click",e=>{e.stopPropagation(),t&&window.open(t,"_blank")}),e.addEventListener("click",()=>{t&&window.open(t,"_blank")})})):e.innerHTML='<div class="portfolio-empty">No transactions found</div>'}function formatTimeAgo(e){if(!e)return"";const t=new Date(e),n=new Date-t,a=Math.floor(n/1e3),o=Math.floor(a/60),s=Math.floor(o/60),l=Math.floor(s/24);return a<60?"just now":o<60?`${o}m ago`:s<24?`${s}h ago`:l<7?`${l}d ago`:t.toLocaleDateString("en-US",{month:"short",day:"numeric"})}let aiState={isOpen:!1,hasApiKey:!1,conversationHistory:[],isLoading:!1,currentTokenAddress:null,messagesHtml:null};function showAiButton(){const e=document.getElementById("btn-ai-chat");e&&(e.style.display="flex")}function hideAiButton(){const e=document.getElementById("btn-ai-chat");e&&(e.style.display="none")}async function toggleAiPanel(){aiState.isOpen?closeAiPanel():await openAiPanel()}async function openAiPanel(){if(!isEmbeddedMode())return;const e=document.getElementById("ai-panel");if(e){aiState.isOpen=!0,e.style.display="flex",setTimeout(()=>e.classList.add("open"),10),window.parent.postMessage({type:"AI_PANEL_OPEN"},"*"),showAiView("loading");try{const e=await api.getGrokStatus();if(aiState.hasApiKey=e.hasApiKey||e.configured,aiState.hasApiKey){showAiView("chat");const e=state.currentToken?.address||document.getElementById("hidden-base-token-address")?.value,t=e&&aiState.currentTokenAddress===e,n=aiState.conversationHistory.length>0;if(t&&n){if(aiState.messagesHtml){const e=document.getElementById("ai-messages");e&&(e.innerHTML=aiState.messagesHtml)}}else aiState.conversationHistory=[],aiState.currentTokenAddress=e,aiState.messagesHtml=null,clearAiMessages(),state.currentToken?await autoAnalyzeToken():addAiMessage("assistant","Load a token to get AI-powered analysis and ask questions about it.")}else showAiView("setup")}catch(e){showAiView("setup")}}}function closeAiPanel(){const e=document.getElementById("ai-panel");if(!e)return;const t=document.getElementById("ai-messages");t&&aiState.conversationHistory.length>0&&(aiState.messagesHtml=t.innerHTML),aiState.isOpen=!1,e.classList.remove("open"),window.parent.postMessage({type:"AI_PANEL_CLOSE"},"*"),setTimeout(()=>{aiState.isOpen||(e.style.display="none")},300)}function showAiView(e){["setup","apikey","chat","loading"].forEach(t=>{const n=document.getElementById(`ai-${t}-view`);n&&(n.style.display=t===e?"flex":"none")})}function toggleApiKeyVisibility(){const e=document.getElementById("ai-api-key-input");e&&(e.type="password"===e.type?"text":"password")}function showAiApiKeyPrompt(){showAiView("apikey"),document.getElementById("ai-api-key-input")?.focus(),clearAiError();const e=document.getElementById("btn-ai-remove-key");e&&(e.style.display=aiState.hasApiKey?"block":"none")}function cancelAiApiKey(){document.getElementById("ai-api-key-input").value="",clearAiError(),aiState.hasApiKey?showAiView("chat"):showAiView("setup")}async function removeAiApiKey(){if(!confirm("Remove your Grok API key? You'll need to enter it again to use AI features."))return;const e=document.getElementById("btn-ai-remove-key");e&&(e.disabled=!0,e.textContent="Removing...");try{const e=await api.removeGrokApiKey();e.success?(aiState.hasApiKey=!1,aiState.conversationHistory=[],aiState.messagesHtml=null,document.getElementById("ai-api-key-input").value="",clearAiError(),showAiView("setup")):showAiError(e.message||"Failed to remove API key")}catch(e){showAiError("Failed to remove API key")}finally{e&&(e.disabled=!1,e.textContent="Remove API Key")}}async function saveAiApiKey(){const e=document.getElementById("ai-api-key-input"),t=e?.value.trim();if(!t)return void showAiError("Please enter your API key");if(!t.startsWith("xai-"))return void showAiError("Invalid key format. Grok keys start with 'xai-'");const n=document.getElementById("btn-ai-save-key");n&&(n.disabled=!0,n.textContent="Validating...");try{const n=await api.saveGrokApiKey(t);n.success?(aiState.hasApiKey=!0,e.value="",clearAiError(),showAiView("chat"),aiState.conversationHistory=[],clearAiMessages(),state.currentToken?await autoAnalyzeToken():addAiMessage("assistant","API key saved! Load a token to get analysis.")):showAiError(n.message||"Failed to save API key")}catch(e){showAiError(e.message||"Failed to validate API key")}finally{n&&(n.disabled=!1,n.textContent="Save")}}function showAiError(e){const t=document.getElementById("ai-key-error");t&&(t.textContent=e,t.style.display="block")}function clearAiError(){const e=document.getElementById("ai-key-error");e&&(e.textContent="",e.style.display="none")}function clearAiMessages(){const e=document.getElementById("ai-messages");e&&(e.innerHTML="")}function addAiMessage(e,t){const n=document.getElementById("ai-messages");if(!n)return;const a=document.createElement("div");a.className=`ai-message ${e}`;const o=formatAiContent(t);a.innerHTML=o,n.appendChild(a),n.scrollTop=n.scrollHeight}function formatAiContent(e){return escapeHtml(e).replace(/\*\*(.*?)\*\*/g,"<strong>$1</strong>").replace(/\*(.*?)\*/g,"<em>$1</em>").replace(/`(.*?)`/g,"<code>$1</code>").replace(/\n/g,"<br>")}async function autoAnalyzeToken(){if(state.currentToken&&!aiState.isLoading){aiState.isLoading=!0,showAiLoadingIndicator(!0);try{const e=buildTokenDataForGrok(),t=await api.analyzeToken(e);t.success&&t.message?(addAiMessage("assistant",t.message),aiState.conversationHistory.push({role:"assistant",content:t.message})):addAiMessage("assistant","I couldn't analyze this token. Try asking me a specific question about it.")}catch(e){addAiMessage("assistant","Analysis failed: "+(e.message||"Unknown error"))}finally{aiState.isLoading=!1,showAiLoadingIndicator(!1)}}}async function sendAiMessage(){const e=document.getElementById("ai-chat-input"),t=e?.value.trim();if(t&&!aiState.isLoading){addAiMessage("user",t),e.value="",aiState.conversationHistory.push({role:"user",content:t}),aiState.isLoading=!0,showAiLoadingIndicator(!0);try{const e=buildTokenDataForGrok(),n=await api.sendGrokMessage(t,e,aiState.conversationHistory);n.success&&n.message?(addAiMessage("assistant",n.message),aiState.conversationHistory.push({role:"assistant",content:n.message})):addAiMessage("assistant","Sorry, I couldn't process that request.")}catch(e){addAiMessage("assistant","Error: "+(e.message||"Failed to get response"))}finally{aiState.isLoading=!1,showAiLoadingIndicator(!1)}}}function showAiLoadingIndicator(e){const t=document.getElementById("ai-messages"),n=t?.querySelector(".ai-typing-indicator");if(e&&!n){const e=document.createElement("div");e.className="ai-message assistant ai-typing-indicator",e.innerHTML='<div class="ai-message-typing"><span></span><span></span><span></span></div>',t?.appendChild(e),t.scrollTop=t.scrollHeight}else!e&&n&&n.remove()}function buildTokenDataForGrok(){const e=state.currentPairData,t=state.currentToken;return t?e?{baseToken:e.baseToken||t,quoteToken:e.quoteToken||state.currentQuoteToken,chainId:e.chainId||state.selectedChain,dexId:e.dexId||state.currentDexId,pairAddress:e.pairAddress||document.getElementById("hidden-pair-address")?.value,priceUsd:e.priceUsd,priceNative:e.priceNative,priceChange:e.priceChange||{},volume:e.volume||{},txns:e.txns||{},liquidity:e.liquidity||{},fdv:e.fdv,marketCap:e.marketCap,pairCreatedAt:e.pairCreatedAt,info:e.info||{},labels:e.labels||state.currentLabels||[],url:e.url}:{baseToken:{name:t.name,symbol:t.symbol,address:t.address||document.getElementById("hidden-base-token-address")?.value},chainId:state.selectedChain,dexId:state.currentDexId,pairAddress:document.getElementById("hidden-pair-address")?.value}:null}function isEmbeddedMode(){return window.parent!==window}function updateAiButtonVisibility(){isEmbeddedMode()&&state.currentToken&&state.user?showAiButton():hideAiButton()}const originalHandleContractAddressChange="function"==typeof handleContractAddressChange?handleContractAddressChange:null;window.addEventListener("message",e=>{if("DEXSCREENER_DATA"!==e.data?.type&&"DEXSCREENER_AUTO_DETECT"!==e.data?.type||setTimeout(updateAiButtonVisibility,500),"CLOSE_AI_PANEL"===e.data?.type){aiState.isOpen=!1,aiState.conversationHistory=[],aiState.messagesHtml=null,aiState.currentTokenAddress=null;const e=document.getElementById("ai-panel");e&&(e.classList.remove("open"),e.style.display="none");const t=document.getElementById("ai-messages");t&&(t.innerHTML="")}});const updateAiOnTokenLoad=()=>{if(state.currentToken){updateAiButtonVisibility();const e=state.currentToken?.address;e&&aiState.currentTokenAddress!==e&&(aiState.conversationHistory=[],aiState.messagesHtml=null,aiState.currentTokenAddress=e,aiState.isOpen&&aiState.hasApiKey&&(clearAiMessages(),autoAnalyzeToken()))}};document.addEventListener("DOMContentLoaded",()=>{if(initPortfolioListeners(),hideAiButton(),!isEmbeddedMode()){const e=document.getElementById("ai-panel");e&&(e.style.display="none",e.style.visibility="hidden",e.style.position="absolute",e.style.left="-9999px")}});
// ============ ORDERS MODULE ============
(function() {
  const ORDER_TYPE_LABELS = {
    limit_buy: 'Limit Buy',
    limit_sell: 'Limit Sell',
    stop_loss: 'Stop Loss',
  };

  // Chains where orders are enabled
  const ORDER_ENABLED_CHAINS = ['ethereum'];

  const CHAIN_EXPLORERS = {
    ethereum: 'https://etherscan.io/tx/',
    base: 'https://basescan.org/tx/',
    arbitrum: 'https://arbiscan.io/tx/',
    polygon: 'https://polygonscan.com/tx/',
    avalanche: 'https://snowscan.xyz/tx/',
    bsc: 'https://bscscan.com/tx/',
    solana: 'https://solscan.io/tx/'
  };

  const NATIVE_SYMBOLS = {
    ethereum: 'ETH', base: 'ETH', arbitrum: 'ETH',
    polygon: 'MATIC', avalanche: 'AVAX', bsc: 'BNB', solana: 'SOL'
  };

  const DEXSCREENER_CHAIN = {
    ethereum: 'ethereum', base: 'base', arbitrum: 'arbitrum',
    polygon: 'polygon', avalanche: 'avalanche', bsc: 'bsc', solana: 'solana'
  };
  const GMGN_CHAIN = {
    ethereum: 'eth', base: 'base', arbitrum: 'arbitrum',
    polygon: 'polygon', avalanche: 'avax', bsc: 'bsc', solana: 'sol'
  };

  let currentOrderTab = 'active';
  let selectedOrderType = 'limit_buy';
  let expandedTokenGroups = {}; // track collapsed/expanded state per token

  // ===== FORMAT MARKET CAP =====
  function formatMarketCap(value) {
    if (value == null || isNaN(value)) return '$--';
    if (value >= 1e9) return '$' + (value / 1e9).toFixed(2) + 'B';
    if (value >= 1e6) return '$' + (value / 1e6).toFixed(2) + 'M';
    if (value >= 1e3) return '$' + (value / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(value);
  }

  // ===== RENDER ORDER CARD =====
  function renderOrderCard(order, isHistory) {
    const typeLabel = ORDER_TYPE_LABELS[order.type] || order.type;
    const mcapDisplay = formatMarketCap(order.triggerMarketCap);
    const isBuy = order.type === 'limit_buy';

    // Trailing badge
    let trailBadge = '';
    if (order.trailingPercent > 0) {
      const trailStatus = order.trailingActive ? 'active' : 'waiting';
      const peakInfo = order.trailingActive && order.trailingPeakMcap
        ? ` ${isBuy ? '↓' : '↑'}${formatMarketCap(order.trailingPeakMcap)}`
        : '';
      trailBadge = `<span class="order-trail-badge ${trailStatus}">Trail ${order.trailingPercent}%${peakInfo}</span>`;
    }

    // Estimated output line
    let estLine = '';
    const est = order.estimatedOutput;
    if (est && est.usdAmount) {
      if (isBuy) {
        estLine = `<span class="order-card-estimate">~${est.tokensAmount?.toLocaleString() || '?'} ${order.tokenSymbol} ($${est.usdAmount.toFixed(2)})</span>`;
      } else {
        estLine = `<span class="order-card-estimate">~${est.nativeAmount?.toFixed(4) || '?'} ${est.nativeSymbol || ''} ($${est.usdAmount.toFixed(2)})</span>`;
      }
    }

    // Explorer links
    const dexChain = DEXSCREENER_CHAIN[order.chain] || order.chain;
    const gmgnChain = GMGN_CHAIN[order.chain] || order.chain;
    const dexUrl = `https://dexscreener.com/${dexChain}/${order.tokenAddress}`;
    const gmgnUrl = `https://gmgn.ai/${gmgnChain}/token/${order.tokenAddress}`;

    const div = document.createElement('div');
    div.className = 'order-card';
    div.innerHTML = `
      <div class="order-card-header">
        <span class="order-card-type ${order.type}">${typeLabel}</span>
        ${trailBadge}
        <span class="order-status-badge ${order.status}">${order.status}</span>
      </div>
      <div class="order-card-body">
        <span class="order-card-token">${order.tokenSymbol}</span>
        <span class="order-card-price">@ ${mcapDisplay} mcap</span>
        <span class="order-card-amount">${isBuy ? order.amountIn + ' native' : order.amountIn + '%'}</span>
      </div>
      ${estLine ? `<div class="order-card-estimate-row">${estLine}</div>` : ''}
      <div class="order-card-footer">
        <span class="order-card-chain">${order.chain}</span>
        <div class="order-card-actions">
          <a href="${dexUrl}" target="_blank" class="order-ext-link" title="DexScreener">DEX</a>
          <a href="${gmgnUrl}" target="_blank" class="order-ext-link" title="GMGN">GMGN</a>
          ${order.status === 'active' ? `<button class="order-cancel-btn" data-id="${order._id}">Cancel</button>` : ''}
          ${isHistory ? `<button class="order-delete-btn" data-id="${order._id}" title="Delete record">✕</button>` : ''}
          ${order.executionTxHash ? `<a href="${CHAIN_EXPLORERS[order.chain] || '#'}${order.executionTxHash}" target="_blank" class="order-tx-link">TX</a>` : ''}
        </div>
      </div>
    `;
    return div;
  }

  // ===== GROUP ORDERS BY TOKEN =====
  function groupOrdersByToken(orders) {
    const groups = {};
    const singles = [];
    // Count per token key
    const counts = {};
    orders.forEach(o => {
      const key = `${o.chain}:${o.tokenAddress}`;
      counts[key] = (counts[key] || 0) + 1;
    });
    orders.forEach(o => {
      const key = `${o.chain}:${o.tokenAddress}`;
      if (counts[key] >= 2) {
        if (!groups[key]) groups[key] = { symbol: o.tokenSymbol, chain: o.chain, tokenAddress: o.tokenAddress, orders: [] };
        groups[key].orders.push(o);
      } else {
        singles.push(o);
      }
    });
    return { groups, singles };
  }

  function renderTokenGroupHeader(group, key) {
    const isExpanded = expandedTokenGroups[key] !== false; // default expanded
    const count = group.orders.length;
    const dexChain = DEXSCREENER_CHAIN[group.chain] || group.chain;
    const gmgnChain = GMGN_CHAIN[group.chain] || group.chain;
    const dexUrl = `https://dexscreener.com/${dexChain}/${group.tokenAddress}`;
    const gmgnUrl = `https://gmgn.ai/${gmgnChain}/token/${group.tokenAddress}`;

    const header = document.createElement('div');
    header.className = 'order-group-header' + (isExpanded ? ' expanded' : '');
    header.innerHTML = `
      <div class="order-group-toggle" data-group="${key}">
        <span class="order-group-arrow">${isExpanded ? '▾' : '▸'}</span>
        <span class="order-group-symbol">${group.symbol}</span>
        <span class="order-group-chain">${group.chain}</span>
        <span class="order-group-count">${count}</span>
      </div>
      <div class="order-group-links">
        <a href="${dexUrl}" target="_blank" class="order-ext-link" title="DexScreener">DEX</a>
        <a href="${gmgnUrl}" target="_blank" class="order-ext-link" title="GMGN">GMGN</a>
      </div>
    `;
    return header;
  }

  // ===== LOAD ORDERS =====
  async function loadOrders(tab) {
    const listEl = document.getElementById(tab === 'active' ? 'orders-active-list' : 'orders-history-list');
    if (!listEl) return;
    listEl.innerHTML = '<div class="orders-empty">Loading...</div>';

    try {
      const params = {};
      if (tab === 'active') {
        params.status = 'active';
      } else {
        params.limit = 50;
      }
      const result = await api.getOrders(params);
      const orders = result.orders || [];

      const filtered = tab === 'active'
        ? orders
        : orders.filter(o => o.status !== 'active');

      if (filtered.length === 0) {
        listEl.innerHTML = `<div class="orders-empty">No ${tab} orders</div>`;
        return;
      }

      listEl.innerHTML = '';
      const { groups, singles } = groupOrdersByToken(filtered);

      // Render grouped tokens first
      Object.keys(groups).forEach(key => {
        const group = groups[key];
        const isExpanded = expandedTokenGroups[key] !== false;

        const wrapper = document.createElement('div');
        wrapper.className = 'order-group';

        const header = renderTokenGroupHeader(group, key);
        wrapper.appendChild(header);

        const body = document.createElement('div');
        body.className = 'order-group-body';
        body.style.display = isExpanded ? 'block' : 'none';
        body.dataset.group = key;
        const isHistory = tab === 'history';
        group.orders.forEach(order => {
          body.appendChild(renderOrderCard(order, isHistory));
        });
        wrapper.appendChild(body);
        listEl.appendChild(wrapper);

        // Toggle handler
        header.querySelector('.order-group-toggle').addEventListener('click', function() {
          const gKey = this.dataset.group;
          const expanded = expandedTokenGroups[gKey] !== false;
          expandedTokenGroups[gKey] = !expanded;
          const bodyEl = listEl.querySelector(`.order-group-body[data-group="${gKey}"]`);
          const arrowEl = this.querySelector('.order-group-arrow');
          if (bodyEl) bodyEl.style.display = expanded ? 'none' : 'block';
          if (arrowEl) arrowEl.textContent = expanded ? '▸' : '▾';
          this.closest('.order-group-header').classList.toggle('expanded', !expanded);
        });
      });

      // Render ungrouped singles
      const isHistory = tab === 'history';
      singles.forEach(order => {
        listEl.appendChild(renderOrderCard(order, isHistory));
      });

      // Attach cancel handlers
      listEl.querySelectorAll('.order-cancel-btn').forEach(btn => {
        btn.addEventListener('click', async function() {
          const orderId = this.dataset.id;
          if (!confirm('Cancel this order?')) return;
          try {
            await api.cancelOrder(orderId);
            loadOrders(currentOrderTab);
            checkTokenActiveOrders();
          } catch (err) {
            alert('Failed to cancel: ' + err.message);
          }
        });
      });

      // Attach delete handlers (history tab)
      listEl.querySelectorAll('.order-delete-btn').forEach(btn => {
        btn.addEventListener('click', async function() {
          const orderId = this.dataset.id;
          try {
            await api.deleteOrderRecord(orderId);
            loadOrders(currentOrderTab);
          } catch (err) {
            alert('Failed to delete: ' + err.message);
          }
        });
      });
    } catch (err) {
      listEl.innerHTML = `<div class="orders-empty">Error: ${err.message}</div>`;
    }
  }

  // ===== SHOW ORDERS SCREEN =====
  function showOrdersScreen() {
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    document.getElementById('screen-orders').classList.add('active');
    loadOrders('active');
  }

  // ===== SELL ESTIMATION =====
  function updateSellEstimate() {
    const estimateEl = document.getElementById('order-sell-estimate');
    if (!estimateEl) return;

    const isSell = selectedOrderType !== 'limit_buy';
    if (!isSell) {
      estimateEl.style.display = 'none';
      return;
    }

    const targetMcap = parseFloat(document.getElementById('order-trigger-mcap').value);
    const sellPct = parseFloat(document.getElementById('order-amount').value);

    if (!targetMcap || !sellPct || !state.currentPairData) {
      estimateEl.style.display = 'none';
      return;
    }

    const pair = state.currentPairData;
    const currentMcap = pair.marketCap || pair.fdv || 0;
    const currentPrice = parseFloat(pair.priceUsd) || 0;
    if (!currentMcap || !currentPrice) {
      estimateEl.style.display = 'none';
      return;
    }

    // Estimate price at target mcap (linear scaling)
    const priceAtTarget = currentPrice * (targetMcap / currentMcap);

    // Token balance from dashboard
    const balRaw = parseFloat(state.currentTokenBalance) || 0;
    if (balRaw <= 0) {
      estimateEl.style.display = 'none';
      return;
    }

    const tokensToSell = balRaw * (sellPct / 100);
    const usdValue = tokensToSell * priceAtTarget;

    // Get native price for chain
    const chain = state.selectedChain;
    const nativeSym = NATIVE_SYMBOLS[chain] || 'ETH';
    const balNativeEl = document.getElementById('balance-native');
    // Estimate native value from USD (use balance strip info)
    const totalUsdEl = document.getElementById('balance-total');
    const nativeBalText = balNativeEl ? balNativeEl.textContent : '0';
    const nativeBal = parseFloat(nativeBalText) || 0;
    const totalUsdText = totalUsdEl ? totalUsdEl.textContent.replace(/[$,]/g, '') : '0';
    const totalUsd = parseFloat(totalUsdText) || 0;
    const nativePriceUsd = nativeBal > 0 && totalUsd > 0 ? totalUsd / nativeBal : 0;
    const nativeValue = nativePriceUsd > 0 ? usdValue / nativePriceUsd : 0;

    estimateEl.style.display = 'block';
    estimateEl.innerHTML = `Sell ${sellPct}% at ${formatMarketCap(targetMcap)}<br>`
      + `<span style="color:var(--accent);">`
      + `~${nativeValue.toFixed(4)} ${nativeSym} (~$${usdValue.toFixed(2)})</span>`;
  }

  // ===== OPEN CREATE ORDER MODAL =====
  function openCreateOrderModal(presetType) {
    const modal = document.getElementById('modal-create-order');
    if (!modal) return;

    // Set preset type
    if (presetType) {
      selectedOrderType = presetType;
    }

    // Update type buttons
    document.querySelectorAll('.order-type-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.orderType === selectedOrderType);
    });

    // Update amount label
    updateAmountLabel();

    // Pre-fill token info from dashboard state
    const tokenSymbol = document.getElementById('order-token-symbol');
    const tokenMcap = document.getElementById('order-token-mcap');
    if (typeof state !== 'undefined' && state.currentPairData) {
      const pair = state.currentPairData;
      tokenSymbol.textContent = pair.baseToken?.symbol || state.currentToken?.symbol || '--';
      const mcap = pair.marketCap || pair.fdv || null;
      tokenMcap.textContent = mcap ? 'MCap: ' + formatMarketCap(mcap) : 'MCap: $--';
    } else {
      tokenSymbol.textContent = '--';
      tokenMcap.textContent = 'MCap: $--';
    }

    // Sell order info: show balance + value
    updateSellInfo();

    // Clear fields
    document.getElementById('order-trigger-mcap').value = '';
    document.getElementById('order-amount').value = '';
    
    document.getElementById('order-slippage').value = '1';
    document.getElementById('order-expires').value = '';
    
    // Show wallet auth status in order modal
    const isWalletAuthorized = state.selectedWallet && state.selectedWallet.orderAuthorized;
    const authStatusEl = document.getElementById('order-auth-status');
    if (authStatusEl) {
      if (isWalletAuthorized) {
        authStatusEl.innerHTML = '<div class="order-wallet-authorized"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg><span>Wallet authorized</span></div>';
      } else {
        authStatusEl.innerHTML = '<div class="order-wallet-not-authorized"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--error)" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg><span>Wallet not authorized — go to <a href="#" id="order-auth-link">Manage Wallets</a> to authorize</span></div>';
        const authLink = document.getElementById('order-auth-link');
        if (authLink) authLink.addEventListener('click', function(ev) { ev.preventDefault(); document.getElementById('modal-create-order').style.display = 'none'; document.querySelectorAll('.screen').forEach(s => s.classList.remove('active')); document.getElementById('screen-manage').classList.add('active'); });
      }
    }
    document.getElementById('order-error').textContent = '';
    const estimateEl = document.getElementById('order-sell-estimate');
    if (estimateEl) estimateEl.style.display = 'none';

    modal.style.display = 'flex';
  }

  function updateSellInfo() {
    const sellInfoEl = document.getElementById('order-sell-info');
    if (!sellInfoEl) return;

    const isSell = selectedOrderType !== 'limit_buy';
    if (!isSell || !state.currentPairData) {
      sellInfoEl.style.display = 'none';
      return;
    }

    const pair = state.currentPairData;
    const sym = pair.baseToken?.symbol || '--';
    const balRaw = parseFloat(state.currentTokenBalance) || 0;
    const price = parseFloat(pair.priceUsd) || 0;
    const usdVal = balRaw * price;

    const balText = document.getElementById('order-sell-balance-text');
    const valText = document.getElementById('order-sell-value-text');
    if (balText) balText.textContent = balRaw > 0 ? `${balRaw.toLocaleString(undefined, { maximumFractionDigits: 4 })} ${sym}` : `0 ${sym}`;
    if (valText) valText.textContent = usdVal > 0 ? `$${usdVal.toFixed(2)}` : '$0.00';

    sellInfoEl.style.display = 'block';
  }

  function updateAmountLabel() {
    const label = document.getElementById('order-amount-label');
    if (selectedOrderType === 'limit_buy') {
      label.textContent = 'Amount (native)';
    } else {
      label.textContent = 'Sell % (1-100)';
    }
    updateSellInfo();
  }

  // ===== SUBMIT ORDER =====
  async function submitOrder() {
    const errEl = document.getElementById('order-error');
    errEl.textContent = '';

    const triggerMcap = document.getElementById('order-trigger-mcap').value;
    const amountIn = document.getElementById('order-amount').value;
    
    const slippage = document.getElementById('order-slippage').value;
    const expiresSelect = document.getElementById('order-expires').value;
    

    if (!triggerMcap || !amountIn) {
      errEl.textContent = 'Fill all required fields';
      return;
    }

    // Check wallet authorization
    if (!state.selectedWallet || !state.selectedWallet.orderAuthorized) {
      errEl.textContent = 'Authorize your wallet first in Manage Wallets';
      return;
    }

    if (typeof state === 'undefined' || !state.selectedWallet || !state.selectedChain) {
      errEl.textContent = 'Select wallet and chain first';
      return;
    }

    // Chain gate
    if (!ORDER_ENABLED_CHAINS.includes(state.selectedChain)) {
      errEl.textContent = 'Orders are only available on Ethereum';
      return;
    }

    if (!state.currentPairData?.baseToken?.address) {
      errEl.textContent = 'Load a token first';
      return;
    }

    // For sell orders, check balance exists
    const isSell = selectedOrderType !== 'limit_buy';
    if (isSell) {
      const balRaw = parseFloat(state.currentTokenBalance) || 0;
      if (balRaw <= 0) {
        errEl.textContent = 'No token balance to sell';
        return;
      }
    }

    // Calculate expiry
    let expiresAt = null;
    if (expiresSelect) {
      const now = Date.now();
      const map = { '1h': 3600000, '6h': 21600000, '24h': 86400000, '7d': 604800000, '30d': 2592000000 };
      expiresAt = new Date(now + (map[expiresSelect] || 0)).toISOString();
    }

    const pair = state.currentPairData;
    const currentMcap = pair.marketCap || pair.fdv || null;
    const submitBtn = document.getElementById('btn-submit-order');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Creating...';

    try {
      await api.createOrder({
        walletId: state.selectedWallet._id,
        type: selectedOrderType,
        chain: state.selectedChain,
        tokenAddress: pair.baseToken.address,
        tokenSymbol: pair.baseToken.symbol,
        tokenName: pair.baseToken.name,
        tokenDecimals: pair.baseToken.decimals || (state.selectedChain === 'solana' ? 9 : 18),
        pairAddress: pair.pairAddress || null,
        dexId: pair.dexId || null,
        dexVersion: pair.dexVersion || null,
        quoteToken: pair.quoteToken || null,
        labels: pair.labels || [],
        triggerMarketCap: parseFloat(triggerMcap),
        currentMarketCap: currentMcap,
        currentPrice: pair.priceUsd ? parseFloat(pair.priceUsd) : null,
        tokenBalance: parseFloat(state.currentTokenBalance) || null,
        amountIn: amountIn.toString(),
        
        slippage: parseFloat(slippage) || 1,
        
        expiresAt,
      });

      document.getElementById('modal-create-order').style.display = 'none';

      // If on orders screen, refresh
      if (document.getElementById('screen-orders').classList.contains('active')) {
        loadOrders(currentOrderTab);
      }
      // Refresh active orders indicator
      checkTokenActiveOrders();
    } catch (err) {
      errEl.textContent = err.message || 'Failed to create order';
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Create Order';
    }
  }

  // ===== EVENT LISTENERS =====
  document.addEventListener('DOMContentLoaded', function() {
    // Orders button in header
    const btnOrders = document.getElementById('btn-orders');
    if (btnOrders) btnOrders.addEventListener('click', showOrdersScreen);

    // Back from orders
    const btnBack = document.getElementById('btn-back-orders');
    if (btnBack) btnBack.addEventListener('click', function() {
      document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
      document.getElementById('screen-dashboard').classList.add('active');
    });

    // Order tabs
    document.querySelectorAll('[data-order-tab]').forEach(tab => {
      tab.addEventListener('click', function() {
        currentOrderTab = this.dataset.orderTab;
        document.querySelectorAll('[data-order-tab]').forEach(t => t.classList.remove('active'));
        this.classList.add('active');
        document.getElementById('orders-active-tab').classList.toggle('active', currentOrderTab === 'active');
        document.getElementById('orders-history-tab').classList.toggle('active', currentOrderTab === 'history');
        loadOrders(currentOrderTab);
      });
    });

    // Create order button
    const btnCreate = document.getElementById('btn-create-order');
    if (btnCreate) btnCreate.addEventListener('click', function() { openCreateOrderModal('limit_buy'); });

    // Quick-create buttons
    const btnSL = document.getElementById('btn-quick-stop-loss');
    if (btnSL) btnSL.addEventListener('click', function() { openCreateOrderModal('stop_loss'); });
    const btnQO = document.getElementById('btn-quick-orders');
    if (btnQO) btnQO.addEventListener('click', showOrdersScreen);

    // Order type selector
    document.querySelectorAll('.order-type-btn').forEach(btn => {
      btn.addEventListener('click', function() {
        selectedOrderType = this.dataset.orderType;
        document.querySelectorAll('.order-type-btn').forEach(b => b.classList.remove('active'));
        this.classList.add('active');
        updateAmountLabel();
      });
    });

    // Live sell estimation on input change
    const triggerMcapInput = document.getElementById('order-trigger-mcap');
    const amountInput = document.getElementById('order-amount');
    if (triggerMcapInput) triggerMcapInput.addEventListener('input', updateSellEstimate);
    if (amountInput) amountInput.addEventListener('input', updateSellEstimate);

    // Modal cancel/backdrop
    const btnCancel = document.getElementById('btn-cancel-order');
    if (btnCancel) btnCancel.addEventListener('click', function() {
      document.getElementById('modal-create-order').style.display = 'none';
    });
    const backdrop = document.getElementById('create-order-backdrop');
    if (backdrop) backdrop.addEventListener('click', function() {
      document.getElementById('modal-create-order').style.display = 'none';
    });

    // Submit order
    const btnSubmit = document.getElementById('btn-submit-order');
    if (btnSubmit) btnSubmit.addEventListener('click', submitOrder);

    // Wallet authorize form handlers
    const btnCancelAuth = document.getElementById('btn-cancel-auth');
    if (btnCancelAuth) btnCancelAuth.addEventListener('click', function() {
      document.getElementById('wallet-auth-form').style.display = 'none';
    });
    const btnConfirmAuth = document.getElementById('btn-confirm-auth');
    if (btnConfirmAuth) btnConfirmAuth.addEventListener('click', async function() {
      const pw = document.getElementById('wallet-auth-password').value;
      const errEl = document.getElementById('wallet-auth-error');
      if (!pw) { errEl.textContent = 'Enter password'; return; }
      const wid = window._authWalletId;
      if (!wid) return;
      this.disabled = true;
      this.textContent = 'Authorizing...';
      try {
        await api.authorizeWalletOrders(wid, pw);
        showToast('Wallet authorized for orders');
        document.getElementById('wallet-auth-form').style.display = 'none';
        const _r = await api.listWallets();
        state.wallets = _r.wallets || _r.data || [];
        updateManageWallets();
        updateWalletSelect();
      } catch (err) {
        errEl.textContent = err.message || 'Wrong password';
      } finally {
        this.disabled = false;
        this.textContent = 'Authorize';
      }
    });
  });

  // ===== CHECK ACTIVE ORDERS FOR CURRENT TOKEN =====
  async function checkTokenActiveOrders() {
    const btnOrders = document.getElementById('btn-orders');
    const btnQuickOrders = document.getElementById('btn-quick-orders');
    const badge = document.getElementById('orders-active-badge');

    // Reset
    if (btnOrders) btnOrders.classList.remove('has-active-orders');
    if (btnQuickOrders) { btnQuickOrders.classList.remove('has-active-orders'); btnQuickOrders.textContent = 'Orders'; }
    if (badge) badge.style.display = 'none';

    if (!state.currentPairData?.baseToken?.address || !ORDER_ENABLED_CHAINS.includes(state.selectedChain)) return;

    try {
      const result = await api.getOrders({
        status: 'active',
        chain: state.selectedChain,
        tokenAddress: state.currentPairData.baseToken.address,
      });
      const count = (result.orders || []).length;
      if (count > 0) {
        if (btnOrders) btnOrders.classList.add('has-active-orders');
        if (btnQuickOrders) {
          btnQuickOrders.classList.add('has-active-orders');
          btnQuickOrders.textContent = `Orders (${count})`;
        }
        // Show/create badge on header btn
        if (badge) {
          badge.textContent = count;
          badge.style.display = 'flex';
        }
      }
    } catch (e) {
      // Silent — non-critical
    }
  }

  // Watch for token loads — observe the token-name element for changes
  let lastCheckedToken = null;
  function onTokenChanged() {
    if (typeof state === 'undefined' || !state.currentPairData) return;
    const addr = state.currentPairData.baseToken?.address;
    if (!addr || addr === lastCheckedToken) return;
    lastCheckedToken = addr;

    const quickRow = document.getElementById('quick-order-row');
    if (quickRow) {
      const chainEnabled = ORDER_ENABLED_CHAINS.includes(state.selectedChain);
      quickRow.style.display = chainEnabled ? 'flex' : 'none';
    }
    checkTokenActiveOrders();
  }

  // MutationObserver on token-name element (updated by main app when a token loads)
  document.addEventListener('DOMContentLoaded', function() {
    const tokenNameEl = document.getElementById('token-name');
    if (tokenNameEl) {
      new MutationObserver(function() { setTimeout(onTokenChanged, 300); })
        .observe(tokenNameEl, { childList: true, characterData: true, subtree: true });
    }
  });

  // Also listen for DexScreener messages as backup hook
  window.addEventListener('message', function(e) {
    if (e.data?.type === 'DEXSCREENER_DATA' || e.data?.type === 'DEXSCREENER_AUTO_DETECT') {
      setTimeout(onTokenChanged, 1500);
    }
  });
})();
