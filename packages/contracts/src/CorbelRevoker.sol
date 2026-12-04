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
 * @notice A revoke-only right for a wallet, through EIP-7702: the wallet delegates its code to this contract and names a
 *         guardian. The guardian can do one thing: set the wallet's approvals to zero (ERC-20 approve to 0, NFT operator
 *         approval off, Permit2 lockdown). It cannot send, swap, sign or approve anything, and cannot change the guardian.
 *
 *  Only the wallet itself (a transaction from the wallet to itself) names or removes the guardian. The wallet keeps
 *  receiving ETH and NFTs as before. Storage lives in its own namespaced slot so it does not collide with anything the
 *  wallet held before. Undelegating the wallet (a new 7702 authorization) removes the whole thing.
 */
contract CorbelRevoker {
    /// keccak256(abi.encode(uint256(keccak256("corbel.revoker")) - 1)) & ~bytes32(uint256(0xff))
    bytes32 private constant SLOT = 0xe0d06c9cd8e98ee67ce25337896eb41b2ea565a0deb0ebd3ea58fd7c35865700;
    address public constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;

    event GuardianSet(address indexed guardian);
    event Revoked(address indexed by, uint256 erc20, uint256 operators, uint256 permit2);

    error NotWallet();
    error NotGuardian();

    function guardian() public view returns (address g) {
        bytes32 s = SLOT;
        assembly {
            g := sload(s)
        }
    }

    /// The wallet itself names the guardian (zero to remove it).
    function setGuardian(address g) external {
        if (msg.sender != address(this)) revert NotWallet();
        bytes32 s = SLOT;
        assembly {
            sstore(s, g)
        }
        emit GuardianSet(g);
    }

    /**
     * Sets approvals to zero. `tokens[i]`/`spenders[i]`: ERC-20 approve(spender, 0). `nfts[j]`/`operators[j]`:
     * setApprovalForAll(operator, false). `p2`: Permit2 allowances locked down. A call that fails is skipped, so one odd
     * token never blocks the rest.
     */
    function revoke(address[] calldata tokens, address[] calldata spenders, address[] calldata nfts, address[] calldata operators, IPermit2Lockdown.TokenSpenderPair[] calldata p2)
        external
    {
        if (msg.sender != guardian() && msg.sender != address(this)) revert NotGuardian();
        require(tokens.length == spenders.length && nfts.length == operators.length, "lengths");
        uint256 a;
        uint256 o;
        for (uint256 i; i < tokens.length; i++) {
            (bool ok, ) = tokens[i].call(abi.encodeWithSelector(0x095ea7b3, spenders[i], uint256(0)));
            if (ok) a++;
        }
        for (uint256 j; j < nfts.length; j++) {
            (bool ok, ) = nfts[j].call(abi.encodeWithSelector(0xa22cb465, operators[j], false));
            if (ok) o++;
        }
        uint256 p;
        if (p2.length > 0 && PERMIT2.code.length > 0) {
            (bool ok, ) = PERMIT2.call(abi.encodeWithSelector(IPermit2Lockdown.lockdown.selector, p2));
            if (ok) p = p2.length;
        }
        emit Revoked(msg.sender, a, o, p);
    }

    // the wallet keeps receiving coins and NFTs while delegated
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

    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == 0x01ffc9a7 || id == 0x150b7a02 || id == 0x4e2312e0;
    }
}
