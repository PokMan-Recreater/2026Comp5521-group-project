// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/**
 * @title MockMST
 * @notice Test token: a plain OpenZeppelin ERC20 with an open mint, standing in for MST.
 */
contract MockMST is ERC20 {
    constructor() ERC20("My Simple Token", "MST") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/**
 * @title FalseReturningERC20
 * @notice Test token whose transfer functions return false instead of reverting.
 * @dev Exercises the `if (!token.transfer...) revert TransferFailed()` branches. Both failure
 *      switches default to true, so the token reports failure until a test turns it off.
 */
contract FalseReturningERC20 is IERC20 {
    string public name = "False Returning Token";
    string public symbol = "FRT";
    uint8 public decimals = 18;

    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    bool public failTransfer = true;
    bool public failTransferFrom = true;

    function setFailTransfer(bool value) external {
        failTransfer = value;
    }

    function setFailTransferFrom(bool value) external {
        failTransferFrom = value;
    }

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
        totalSupply += amount;
        emit Transfer(address(0), to, amount);
    }

    function transfer(address to, uint256 value) external returns (bool) {
        if (failTransfer) return false;

        balanceOf[msg.sender] -= value;
        balanceOf[to] += value;
        emit Transfer(msg.sender, to, value);
        return true;
    }

    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        if (failTransferFrom) return false;

        allowance[from][msg.sender] -= value;
        balanceOf[from] -= value;
        balanceOf[to] += value;
        emit Transfer(from, to, value);
        return true;
    }
}

/**
 * @title ReentrantERC20
 * @notice Test token that calls back into a target during transfer / transferFrom.
 * @dev Proves that the nonReentrant guard protects the ERC20 leg's entry points.
 */
contract ReentrantERC20 is ERC20 {
    address public attackTarget;
    bytes public attackCalldata;
    bool private _attacking;

    constructor() ERC20("Reentrant Token", "REENT") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    /// @notice Configures the call this token performs while a transfer is in flight.
    function setAttack(address target, bytes calldata data) external {
        attackTarget = target;
        attackCalldata = data;
    }

    function transfer(address to, uint256 value) public override returns (bool) {
        _reenter();
        return super.transfer(to, value);
    }

    function transferFrom(address from, address to, uint256 value) public override returns (bool) {
        _reenter();
        return super.transferFrom(from, to, value);
    }

    /// @dev Performs the configured call once per transfer and bubbles up any revert data unchanged.
    function _reenter() private {
        address target = attackTarget;
        if (target == address(0) || _attacking) return;

        _attacking = true;
        // solhint-disable-next-line avoid-low-level-calls
        (bool success, bytes memory data) = target.call(attackCalldata);
        if (!success) {
            assembly {
                revert(add(data, 0x20), mload(data))
            }
        }
    }
}
