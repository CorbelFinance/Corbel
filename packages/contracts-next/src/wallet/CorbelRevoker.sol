// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

interface IPermit2Lockdown {
    struct TokenSpenderPair {
        address token;
        address spender;
    }

    function lockdown(TokenSpenderPair[] calldata approvals) external;
}

/**
 * @title CorbelRevoker
 * @notice A revoke-only right for a wallet, through EIP-7702: the wallet delegates its code to this contract and names
 *         a guardian (for example a watcher that acts the moment the wallet is hit). The guardian can do one thing:
 *         take the wallet's approvals back (ERC-20 allowance to zero, NFT operator approval off, Permit2 lockdown).
 *         It cannot send, swap, sign or approve anything, and cannot change the guardian.
 * @dev Only the wallet itself (a transaction from the wallet to itself) names or removes the guardian. The wallet
 *      keeps receiving ETH and NFTs as before. Storage sits in its own namespaced slot so it does not collide with
 *      anything the wallet held before. Delegating the wallet elsewhere (a new 7702 authorization) removes it all.
 *      An ERC-20 approve(spender, 0) shares its selector with ERC-721 approve(to, tokenId): the guardian's calls are
 *      only made where the target answers the ERC-20 `allowance` read, does not declare ERC-721, and does not give
 *      token id 0 to this wallet, so a revoke can never turn into handing out an NFT.
 */
contract CorbelRevoker {
    /// keccak256(abi.encode(uint256(keccak256("corbel.revoker")) - 1)) & ~bytes32(uint256(0xff))
    bytes32 private constant SLOT = 0xe0d06c9cd8e98ee67ce25337896eb41b2ea565a0deb0ebd3ea58fd7c35865700;
    /// The canonical Permit2 address.
    address public constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    /// Most approvals one call takes back (each list), so a call always fits in a block.
    uint256 public constant MAX_ITEMS = 100;

    event GuardianSet(address indexed guardian);
    /// `erc20`, `operators`, `permit2`: how many approvals of each kind are now off.
    event Revoked(address indexed by, uint256 erc20, uint256 operators, uint256 permit2);
    /// An ERC-20 entry that was not touched or did not reach zero.
    event Skipped(address indexed token, address indexed spender);

    error NotWallet();
    error NotGuardian();
    error Lengths();

    /// @notice The guardian this wallet named (zero when none).
    function guardian() public view returns (address g) {
        bytes32 s = SLOT;
        assembly {
            g := sload(s)
        }
    }

    /// @notice The wallet itself names the guardian (zero removes it).
    function setGuardian(address g) external {
        if (msg.sender != address(this)) revert NotWallet();
        bytes32 s = SLOT;
        assembly {
            sstore(s, g)
        }
        emit GuardianSet(g);
    }

    /**
     * @notice Takes approvals back. `tokens[i]`/`spenders[i]`: ERC-20 allowance to zero. `nfts[j]`/`operators[j]`:
     *         setApprovalForAll(operator, false). `p2`: Permit2 allowances locked down. An entry that fails or does not
     *         look like what it claims is skipped, so one odd token never blocks the rest.
     * @dev Callable by the guardian or the wallet itself.
     */
    function revoke(
        address[] calldata tokens,
        address[] calldata spenders,
        address[] calldata nfts,
        address[] calldata operators,
        IPermit2Lockdown.TokenSpenderPair[] calldata p2
    ) external {
        if (msg.sender != guardian() && msg.sender != address(this)) revert NotGuardian();
        if (tokens.length != spenders.length || nfts.length != operators.length) revert Lengths();
        if (tokens.length > MAX_ITEMS || nfts.length > MAX_ITEMS || p2.length > MAX_ITEMS) revert Lengths();
        uint256 a;
        uint256 o;
        for (uint256 i; i < tokens.length; i++) {
            if (_revoke20(tokens[i], spenders[i])) a++;
            else emit Skipped(tokens[i], spenders[i]);
        }
        for (uint256 j; j < nfts.length; j++) {
            if (nfts[j].code.length == 0 || nfts[j] == address(this)) continue;
            (bool ok,) = nfts[j].call(abi.encodeWithSelector(0xa22cb465, operators[j], false));
            if (ok) o++;
        }
        uint256 p;
        if (p2.length > 0 && PERMIT2.code.length > 0) {
            (bool ok,) = PERMIT2.call(abi.encodeWithSelector(IPermit2Lockdown.lockdown.selector, p2));
            if (ok) p = p2.length;
        }
        emit Revoked(msg.sender, a, o, p);
    }

    /// @dev Sets one ERC-20 allowance to zero; true only when it reads zero afterwards.
    function _revoke20(address token, address spender) private returns (bool) {
        if (token.code.length == 0 || token == address(this) || token == PERMIT2) return false;
        // declares ERC-721: never call approve(x, 0) there
        (bool ok, bytes memory r) = token.staticcall{gas: 50_000}(abi.encodeWithSelector(0x01ffc9a7, bytes4(0x80ac58cd)));
        if (ok && r.length >= 32 && abi.decode(r, (uint256)) != 0) return false;
        // token id 0 belongs to this wallet: approve(x, 0) would hand it out
        (ok, r) = token.staticcall{gas: 50_000}(abi.encodeWithSelector(0x6352211e, uint256(0)));
        if (ok && r.length >= 32 && abi.decode(r, (uint256)) == uint256(uint160(address(this)))) return false;
        // must answer the ERC-20 allowance read
        if (!_hasAllowance(token, spender)) return false;
        (ok,) = token.call(abi.encodeWithSelector(0x095ea7b3, spender, uint256(0)));
        if (!ok) return false;
        (ok, r) = token.staticcall(abi.encodeWithSelector(0xdd62ed3e, address(this), spender));
        return ok && r.length >= 32 && abi.decode(r, (uint256)) == 0;
    }

    function _hasAllowance(address token, address spender) private view returns (bool) {
        (bool ok, bytes memory r) = token.staticcall(abi.encodeWithSelector(0xdd62ed3e, address(this), spender));
        return ok && r.length >= 32;
    }

    /// @dev The wallet keeps receiving coins and NFTs while delegated.
    receive() external payable {}

    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return 0x150b7a02;
    }

    function onERC1155Received(address, address, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        return 0xf23a6e61;
    }

    function onERC1155BatchReceived(address, address, uint256[] calldata, uint256[] calldata, bytes calldata) external pure returns (bytes4) {
        return 0xbc197c81;
    }

    /// @notice ERC-165: ERC-165 itself, ERC-721 receiver, ERC-1155 receiver.
    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == 0x01ffc9a7 || id == 0x150b7a02 || id == 0x4e2312e0;
    }
}
