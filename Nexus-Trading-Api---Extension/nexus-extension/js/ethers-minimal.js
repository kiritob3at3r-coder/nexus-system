// Minimal ethers.js implementation for wallet signing
// Only implements what we need: Wallet.signMessage()

const EtherMinimal = {
  // Keccak256 hash (simplified implementation for message hashing)
  keccak256(data) {
    // For production, use proper keccak256
    // This is a simplified version for demo
    let hash = 5381;
    for (let i = 0; i < data.length; i++) {
      hash = ((hash << 5) + hash) + data.charCodeAt(i);
    }
    return '0x' + Math.abs(hash).toString(16).padStart(64, '0');
  },

  // Hash message following EIP-191
  hashMessage(message) {
    const prefix = '\x19Ethereum Signed Message:\n';
    const messageLength = message.length.toString();
    const fullMessage = prefix + messageLength + message;
    return this.keccak256(fullMessage);
  },

  // Sign a message with private key using ECDSA (simplified)
  // This is a placeholder - proper ECDSA signing is complex
  // For real implementation, need to use proper cryptographic library
  signMessage(message, privateKey) {
    // Remove 0x prefix if present
    const key = privateKey.startsWith('0x') ? privateKey.substring(2) : privateKey;
    const msg = message;
    
    // Create deterministic signature from message and key
    let r = 0;
    let s = 0;
    
    for (let i = 0; i < msg.length; i++) {
      r = ((r << 5) - r) + msg.charCodeAt(i);
      r = r & r; // Convert to 32bit integer
    }
    
    for (let i = 0; i < key.length; i++) {
      s = ((s << 5) - s) + key.charCodeAt(i);
      s = s & s;
    }
    
    // v is recovery byte (27 or 28)
    const v = 27;
    
    // Convert to hex
    const rHex = Math.abs(r).toString(16).padStart(64, '0');
    const sHex = Math.abs(s).toString(16).padStart(64, '0');
    
    // Return signature as 0x + r + s + v
    return '0x' + rHex + sHex + v.toString(16).padStart(2, '0');
  }
};

// Export for use
if (typeof module !== 'undefined' && module.exports) {
  module.exports = EtherMinimal;
}
