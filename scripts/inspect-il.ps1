param(
  [string]$AssemblyPath = 'D:\SteamLibrary\steamapps\common\Aotenjo\Aotenjo_Data\Managed\Assembly-CSharp.dll',
  [string]$TypeName = 'Aotenjo.ModManager',
  [string[]]$MethodNames = @('Start','Initialize','LoadMod','LoadInitScriptForMod','LoadLuaScript')
)
$assembly = [System.Reflection.Assembly]::LoadFrom($AssemblyPath)
$type = $assembly.GetType($TypeName, $true)
$flags = [System.Reflection.BindingFlags]'Public,NonPublic,Instance,Static,DeclaredOnly'
$opcodes = @{}
foreach ($field in [System.Reflection.Emit.OpCodes].GetFields([System.Reflection.BindingFlags]'Public,Static')) {
  $opcode = $field.GetValue($null)
  $opcodes[([int]$opcode.Value -band 0xffff)] = $opcode
}
foreach ($method in (@($type.GetMethods($flags)) + @($type.GetConstructors($flags))) | Where-Object { $_.Name -in $MethodNames }) {
  Write-Output "--- $method"
  $body = $method.GetMethodBody()
  if ($null -eq $body) { continue }
  $bytes = $body.GetILAsByteArray()
  $offset = 0
  while ($offset -lt $bytes.Length) {
    $start = $offset
    $value = [int]$bytes[$offset]; $offset++
    if ($value -eq 0xfe) { $value = 0xfe00 -bor [int]$bytes[$offset]; $offset++ }
    $opcode = $opcodes[$value]
    if ($null -eq $opcode) { throw "Unknown opcode $value at $start" }
    $operand = ''
    switch ($opcode.OperandType.ToString()) {
      'InlineNone' { }
      'ShortInlineI' { $operand = [string]([int]$bytes[$offset] - (([int]$bytes[$offset] -band 128) * 2)); $offset++ }
      'ShortInlineVar' { $operand = [string]$bytes[$offset]; $offset++ }
      'InlineVar' { $operand = [string][BitConverter]::ToUInt16($bytes,$offset); $offset += 2 }
      'ShortInlineBrTarget' { $operand = ('{0:x4}' -f ($offset + 1 + ([int]$bytes[$offset] - (([int]$bytes[$offset] -band 128) * 2)))); $offset++ }
      'InlineBrTarget' { $operand = ('{0:x4}' -f ($offset + 4 + [BitConverter]::ToInt32($bytes,$offset))); $offset += 4 }
      'InlineI' { $operand = [string][BitConverter]::ToInt32($bytes,$offset); $offset += 4 }
      'InlineI8' { $offset += 8 }
      'ShortInlineR' { $offset += 4 }
      'InlineR' { $offset += 8 }
      'InlineSwitch' { $count = [BitConverter]::ToInt32($bytes, $offset); $offset += 4 + 4 * $count }
      default {
        $token = [BitConverter]::ToInt32($bytes, $offset); $offset += 4
        try {
          if ($opcode.OperandType.ToString() -eq 'InlineString') { $operand = '"' + $method.Module.ResolveString($token) + '"' }
          elseif ($opcode.OperandType.ToString() -in @('InlineMethod','InlineField','InlineType','InlineTok')) {
            $member = $method.Module.ResolveMember($token)
            $operand = "$($member.DeclaringType)::$($member.Name)"
          }
        } catch { $operand = "token:$token" }
      }
    }
    if ($true) { Write-Output ('  {0:x4} {1} {2}' -f $start, $opcode.Name, $operand) }
  }
}
