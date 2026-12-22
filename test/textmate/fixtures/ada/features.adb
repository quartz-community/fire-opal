--  Opal test text (MIT, Opal contributors): Ada 2012/2022 constructs from the Reference Manual.
with Ada.Text_IO; use Ada.Text_IO;
with Ada.Containers.Vectors;
limited private with Ada.Finalization;

package body Shapes is

   type Color is (Red, Green, Blue);
   type Byte is mod 2**8;
   type Small is range -10 .. 10 with Size => 8;
   subtype Index is Positive range 1 .. 16#FF#;
   type Matrix is array (Index range <>, Index range <>) of Long_Float;
   type Node;
   type Node_Access is access all Node;
   type Shape is abstract tagged record
      X, Y   : Float := 0.0;
      Next   : Node_Access;
   end record;

   type Circle is new Shape with record
      Radius : Float := 1.0E-3;
   end record;

   Max_Count : constant := 1_000_000;
   Mask      : constant Byte := 2#1010_0101#;
   Ratio     : constant := 16#F.FF#E+2;
   Tick      : constant Character := ''';
   Quote     : constant String := "say ""hi"" -- not a comment";

   generic
      type Element is private;
      with function "<" (L, R : Element) return Boolean is <>;
   procedure Sort (Items : in out Element_Array);

   function Area (S : Circle) return Float is
     (3.14159 * S.Radius ** 2)
     with Pre => S.Radius >= 0.0, Inline;

   overriding procedure Draw (S : in Circle; Canvas : not null access Surface'Class) is
      Count : Natural := 0;
   begin
      Outer : for I in Items'Range loop
         for J in reverse Items'First .. I loop
            exit Outer when Items (J) = Character'Val (0);
            Count := @ + 1;
         end loop;
      end loop Outer;
      <<Retry>>
      case S.Kind is
         when Red | Green => null;
         when others      => goto Retry;
      end case;
      if Count > 0 and then Count mod 2 /= 0 then
         Put_Line ("Odd: " & Integer'Image (Count));
      elsif not Ready then
         raise Program_Error with "not ready";
      else
         Reset;
      end if;
      Ada.Text_IO.Put_Line
        (Item => Character'('x') & "!");
   exception
      when E : Constraint_Error =>
         Put_Line (Ada.Exceptions.Exception_Message (E));
   end Draw;

   protected type Counter is
      entry Wait (N : Positive);
      procedure Increment;
   private
      Value : Integer := 0;
   end Counter;

   task body Worker is
   begin
      select
         accept Start (Id : Integer) do
            Current := Id;
         end Start;
      or
         delay 1.5;
      end select;
   end Worker;

   pragma Assert (Max_Count > 0);
   procedure Free is new Ada.Unchecked_Deallocation (Node, Node_Access);
   function "+" (L, R : Vector) return Vector renames Add;
   Total : Integer := [for I in 1 .. 10 => I]'Reduce ("+", 0);
end Shapes;
