// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "./lib/ERC20.sol";
import {Math} from "./lib/Math.sol";
import {ReentrancyGuard, SafeTransfer} from "./lib/SafeTransfer.sol";

interface IERC20Bal {
    function balanceOf(address) external view returns (uint256);
    function decimals() external view returns (uint8);
}

/// The ERC-4626 functions Corbel One uses on the vault it earns in.
interface IERC4626Min {
    function asset() external view returns (address);
    function balanceOf(address) external view returns (uint256);
    function previewRedeem(uint256 shares) external view returns (uint256);
    function deposit(uint256 assets, address receiver) external returns (uint256);
    function withdraw(uint256 assets, address receiver, address owner) external returns (uint256);
    function transfer(address to, uint256 value) external returns (bool);
}

/**
 * @title CorbelOne
 * @notice Corbel One: one USDG balance, held as ERC-4626 shares, that earns while it waits and spends in one step.
 *
 *  - Earn: deposited USDG is placed in one lending vault (an ERC-4626 vault over USDG, fixed at deployment; on
 *    Robinhood Chain a Morpho vault). Interest accrues to that vault's shares, which this contract holds for all
 *    depositors; each depositor owns a share of the whole. If the lending vault refuses a deposit, the USDG waits
 *    here idle and still counts.
 *  - Spend: `spend` redeems part of the balance and swaps it in the same transaction, through a separate executor
 *    that holds nothing between calls, and checks the receiver got at least `minOut`.
 *  - Leave: `withdraw`/`redeem` pay USDG to any address. `exitInKind` pays a share of the idle USDG and of the
 *    lending vault's shares directly, so a depositor can always leave, even when the lending vault has no free cash.
 *
 *  No one but the share holder (or someone they approved) can move their balance. There is no admin withdraw,
 *  sweep, vault switch or upgrade. Withdrawals and exits can never be paused. The guardian can only pause new
 *  deposits, set the deposit cap, and hand on or renounce its role. A virtual share offset (10^6) blunts
 *  first-depositor inflation. No rate is promised: the lending vault can lose value.
 */
contract CorbelOne is ERC20, ReentrancyGuard {
    using SafeTransfer for address;

    /// What `spend` asks the executor to do with the redeemed USDG.
    struct Swap {
        address target; // the router or pool to call
        bool payFirst; // true: send the USDG to the target before the call; false: approve the target for it
        bytes data; // the call
        address tokenOut; // what the receiver must get (address(0): the chain's native coin)
        uint256 minOut; // at least this much of it, measured at the receiver
        address receiver;
    }

    event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares);
    event Withdraw(address indexed sender, address indexed receiver, address indexed owner, uint256 assets, uint256 shares);
    /// @notice A depositor left with a share of the idle USDG and of the lending vault's shares.
    event ExitInKind(address indexed sender, address indexed receiver, address indexed owner, uint256 shares, uint256 assetsOut, uint256 vaultSharesOut);
    /// @notice Part of a balance was spent through a swap in one step.
    event Spent(address indexed owner, address indexed receiver, uint256 assets, uint256 shares, address target, address tokenOut, uint256 amountOut);
    /// @notice USDG was placed in the lending vault (or left idle when it refused).
    event Parked(uint256 assets, bool placed);
    event DepositsPaused(bool paused);
    event CapSet(uint256 cap);
    event GuardianSet(address guardian);

    error NotGuardian();
    error DepositLimit();
    error ZeroShares();
    error ZeroAssets();
    error Allowance();
    error AssetTaxed();
    error WrongVaultAsset();
    error BadTarget();
    error ZeroAddress();

    uint8 private constant OFFSET = 6;
    /// @notice The asset (USDG).
    address public immutable asset;
    /// @notice The ERC-4626 vault deposits earn in; zero keeps everything idle.
    address public immutable yieldVault;
    /// @notice The executor `spend` swaps through. It holds nothing between calls and has no allowance from here.
    CorbelOneSpender public immutable spender;

    address public guardian;
    bool public depositsPaused;
    /// @notice Total assets above which deposits are refused.
    uint256 public cap;

    constructor(address asset_, address yieldVault_, address guardian_, uint256 cap_)
        ERC20("Corbel One USDG", "c1USDG", IERC20Bal(asset_).decimals() + OFFSET)
    {
        if (asset_ == address(0)) revert ZeroAddress();
        if (yieldVault_ != address(0) && IERC4626Min(yieldVault_).asset() != asset_) revert WrongVaultAsset();
        asset = asset_;
        yieldVault = yieldVault_;
        guardian = guardian_;
        cap = cap_;
        spender = new CorbelOneSpender();
        emit GuardianSet(guardian_);
        emit CapSet(cap_);
    }

    modifier onlyGuardian() {
        if (msg.sender != guardian) revert NotGuardian();
        _;
    }

    // ------------------------------------------------------------------ guardian: deposits only

    /// @notice Pause or resume new deposits. Withdrawals are never affected.
    function setDepositsPaused(bool p) external onlyGuardian {
        depositsPaused = p;
        emit DepositsPaused(p);
    }

    /// @notice Set the total-assets cap for deposits.
    function setCap(uint256 c) external onlyGuardian {
        cap = c;
        emit CapSet(c);
    }

    /// @notice Hand the role on, or renounce it with address(0) (deposit settings then stay as they are).
    function setGuardian(address g) external onlyGuardian {
        guardian = g;
        emit GuardianSet(g);
    }

    // ------------------------------------------------------------------ ERC-4626 views

    /// @notice USDG held idle here.
    function idleAssets() public view returns (uint256) {
        return IERC20Bal(asset).balanceOf(address(this));
    }

    /// @notice The lending vault's shares held here, and what they redeem for now.
    function earningAssets() public view returns (uint256 vaultShares, uint256 assets) {
        if (yieldVault == address(0)) return (0, 0);
        vaultShares = IERC4626Min(yieldVault).balanceOf(address(this));
        assets = vaultShares == 0 ? 0 : IERC4626Min(yieldVault).previewRedeem(vaultShares);
    }

    /// @notice Idle USDG plus what the lending vault's shares redeem for.
    function totalAssets() public view returns (uint256) {
        (, uint256 e) = earningAssets();
        return idleAssets() + e;
    }

    function convertToShares(uint256 assets) public view returns (uint256) {
        return Math.mulDiv(assets, totalSupply + 10 ** OFFSET, totalAssets() + 1);
    }

    function convertToAssets(uint256 shares) public view returns (uint256) {
        return Math.mulDiv(shares, totalAssets() + 1, totalSupply + 10 ** OFFSET);
    }

    function maxDeposit(address) public view returns (uint256) {
        if (depositsPaused) return 0;
        uint256 t = totalAssets();
        return t >= cap ? 0 : cap - t;
    }

    function maxMint(address r) external view returns (uint256) {
        return convertToShares(maxDeposit(r));
    }

    function maxWithdraw(address owner) external view returns (uint256) {
        return convertToAssets(balanceOf[owner]);
    }

    function maxRedeem(address owner) external view returns (uint256) {
        return balanceOf[owner];
    }

    function previewDeposit(uint256 assets) public view returns (uint256) {
        return convertToShares(assets);
    }

    function previewMint(uint256 shares) public view returns (uint256) {
        return Math.mulDivUp(shares, totalAssets() + 1, totalSupply + 10 ** OFFSET);
    }

    function previewWithdraw(uint256 assets) public view returns (uint256) {
        return Math.mulDivUp(assets, totalSupply + 10 ** OFFSET, totalAssets() + 1);
    }

    function previewRedeem(uint256 shares) public view returns (uint256) {
        return convertToAssets(shares);
    }

    // ------------------------------------------------------------------ ERC-4626 actions

    /// @notice Deposit USDG for `receiver`; it is placed in the lending vault.
    function deposit(uint256 assets, address receiver) external nonReentrant returns (uint256 shares) {
        if (assets > maxDeposit(receiver)) revert DepositLimit();
        shares = previewDeposit(assets);
        if (shares == 0) revert ZeroShares();
        _pull(assets);
        _mint(receiver, shares);
        emit Deposit(msg.sender, receiver, assets, shares);
        _park(assets);
    }

    /// @notice Mint exactly `shares` for `receiver`, paying what they cost (rounded up).
    function mint(uint256 shares, address receiver) external nonReentrant returns (uint256 assets) {
        if (shares == 0) revert ZeroShares();
        assets = previewMint(shares);
        if (assets > maxDeposit(receiver)) revert DepositLimit();
        _pull(assets);
        _mint(receiver, shares);
        emit Deposit(msg.sender, receiver, assets, shares);
        _park(assets);
    }

    /// @notice Pay exactly `assets` USDG to `receiver`, burning the owner's shares (rounded up).
    function withdraw(uint256 assets, address receiver, address owner) external nonReentrant returns (uint256 shares) {
        if (assets == 0) revert ZeroAssets();
        shares = previewWithdraw(assets);
        _spendAllowance(owner, shares);
        _burn(owner, shares);
        _free(assets);
        asset.safeTransfer(receiver, assets);
        emit Withdraw(msg.sender, receiver, owner, assets, shares);
    }

    /// @notice Burn exactly `shares` of the owner's and pay what they are worth (rounded down) to `receiver`.
    function redeem(uint256 shares, address receiver, address owner) external nonReentrant returns (uint256 assets) {
        assets = previewRedeem(shares);
        if (assets == 0) revert ZeroAssets();
        _spendAllowance(owner, shares);
        _burn(owner, shares);
        _free(assets);
        asset.safeTransfer(receiver, assets);
        emit Withdraw(msg.sender, receiver, owner, assets, shares);
    }

    /// @notice Leave without needing the lending vault to have cash: burn `shares` and receive the same fraction
    ///         of the idle USDG and of the lending vault's shares held here (rounded down).
    function exitInKind(uint256 shares, address receiver, address owner)
        external
        nonReentrant
        returns (uint256 assetsOut, uint256 vaultSharesOut)
    {
        if (shares == 0) revert ZeroShares();
        uint256 supply = totalSupply + 10 ** OFFSET;
        assetsOut = Math.mulDiv(idleAssets(), shares, supply);
        (uint256 held,) = earningAssets();
        vaultSharesOut = Math.mulDiv(held, shares, supply);
        _spendAllowance(owner, shares);
        _burn(owner, shares);
        if (assetsOut > 0) asset.safeTransfer(receiver, assetsOut);
        if (vaultSharesOut > 0) yieldVault.safeTransfer(receiver, vaultSharesOut);
        emit ExitInKind(msg.sender, receiver, owner, shares, assetsOut, vaultSharesOut);
    }

    /// @notice Spend `assets` of the owner's balance in one step: the shares are burned, the USDG is taken out of
    ///         the lending vault and handed to the executor, which runs the swap and checks that `s.receiver` got
    ///         at least `s.minOut` of `s.tokenOut`. Unused USDG goes back to the owner's address.
    /// @return amountOut What the receiver got.
    function spend(uint256 assets, address owner, Swap calldata s) external nonReentrant returns (uint256 amountOut) {
        if (assets == 0) revert ZeroAssets();
        if (s.target == address(0) || s.target == asset || s.target == address(this) || s.target == yieldVault || s.target == address(spender)) {
            revert BadTarget();
        }
        uint256 shares = previewWithdraw(assets);
        _spendAllowance(owner, shares);
        _burn(owner, shares);
        _free(assets);
        asset.safeTransfer(address(spender), assets);
        amountOut = spender.run(asset, assets, s, owner);
        emit Spent(owner, s.receiver, assets, shares, s.target, s.tokenOut, amountOut);
    }

    // ------------------------------------------------------------------ internal

    function _pull(uint256 assets) internal {
        // only what actually arrives counts (a fee-on-transfer asset cannot mint free shares)
        uint256 before = idleAssets();
        asset.safeTransferFrom(msg.sender, address(this), assets);
        if (idleAssets() - before != assets) revert AssetTaxed();
    }

    /// Place `assets` in the lending vault. A refusal leaves them idle (still counted, still withdrawable).
    function _park(uint256 assets) internal {
        if (yieldVault == address(0)) return;
        asset.safeApprove(yieldVault, assets);
        bool placed;
        try IERC4626Min(yieldVault).deposit(assets, address(this)) returns (uint256) {
            placed = true;
        } catch {}
        asset.safeApprove(yieldVault, 0);
        emit Parked(assets, placed);
    }

    /// Make sure `assets` USDG is idle here, taking the shortfall out of the lending vault.
    function _free(uint256 assets) internal {
        uint256 idle = idleAssets();
        if (idle >= assets) return;
        IERC4626Min(yieldVault).withdraw(assets - idle, address(this), address(this));
    }

    function _spendAllowance(address owner, uint256 shares) internal {
        if (msg.sender == owner) return;
        uint256 a = allowance[owner][msg.sender];
        if (a != type(uint256).max) {
            if (a < shares) revert Allowance();
            allowance[owner][msg.sender] = a - shares;
        }
    }
}

/**
 * @title CorbelOneSpender
 * @notice Runs one swap for Corbel One with USDG just handed to it, then checks the result. It holds nothing between
 *         calls and nobody has approved it for anything, so the call it makes can only touch the USDG of this one
 *         spend. Only the Corbel One contract that created it can call it.
 */
contract CorbelOneSpender {
    using SafeTransfer for address;

    address public immutable one;

    error NotOne();
    error SwapFailed(bytes reason);
    error TooLittle(uint256 got, uint256 minOut);

    constructor() {
        one = msg.sender;
    }

    /// @notice Pay or approve `s.target` with `amount` of `usdg`, make the call, return leftover USDG to `refundTo`,
    ///         forward any `s.tokenOut` left here to the receiver, and require the receiver gained at least minOut.
    function run(address usdg, uint256 amount, CorbelOne.Swap calldata s, address refundTo) external returns (uint256 got) {
        if (msg.sender != one) revert NotOne();
        uint256 before = _bal(s.tokenOut, s.receiver);
        if (s.payFirst) usdg.safeTransfer(s.target, amount);
        else usdg.safeApprove(s.target, amount);
        (bool ok, bytes memory ret) = s.target.call(s.data);
        if (!ok) revert SwapFailed(ret);
        if (!s.payFirst) usdg.safeApprove(s.target, 0);
        uint256 left = _bal(usdg, address(this));
        if (left > 0) usdg.safeTransfer(refundTo, left);
        if (s.tokenOut != address(0) && s.tokenOut != usdg) {
            uint256 stray = _bal(s.tokenOut, address(this));
            if (stray > 0) s.tokenOut.safeTransfer(s.receiver, stray);
        }
        got = _bal(s.tokenOut, s.receiver) - before;
        if (got < s.minOut) revert TooLittle(got, s.minOut);
    }

    function _bal(address token, address who) private view returns (uint256) {
        return token == address(0) ? who.balance : IERC20Bal(token).balanceOf(who);
    }
}
