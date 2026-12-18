import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import ConfirmDialog from '@/components/ui/confirm-dialog';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { SidePanel } from '@/components/ui/side-panel';
import { PanelHeader } from '@/components/ui/panel';

const meta = {
  title: 'UI/Overlays',
  parameters: { layout: 'padded' },
} satisfies Meta;

export default meta;

export const DialogStory: StoryObj = {
  name: 'Dialog',
  render: () => {
    function Demo() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Button variant="outline" onClick={() => setOpen(true)}>
            Abrir dialog
          </Button>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent>
              <PanelHeader>
                <DialogTitle>Confirmar ação</DialogTitle>
                <DialogDescription>Descrição do dialog em muted-foreground.</DialogDescription>
              </PanelHeader>
              <p className="text-sm">Conteúdo do dialog.</p>
            </DialogContent>
          </Dialog>
        </>
      );
    }
    return <Demo />;
  },
};

export const PopoverStory: StoryObj = {
  name: 'Popover',
  render: () => (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline">Abrir popover</Button>
      </PopoverTrigger>
      <PopoverContent>
        <p className="text-sm font-medium">Popover</p>
        <p className="mt-1 text-sm text-muted-foreground">Conteúdo curto ancorado no gatilho.</p>
      </PopoverContent>
    </Popover>
  ),
};

export const SheetStory: StoryObj = {
  name: 'Sheet',
  render: () => (
    <Sheet>
      <SheetTrigger asChild>
        <Button variant="outline">Abrir sheet</Button>
      </SheetTrigger>
      <SheetContent>
        <PanelHeader>
          <SheetTitle>Sheet</SheetTitle>
          <SheetDescription>Painel lateral do sheet.</SheetDescription>
        </PanelHeader>
        <p className="px-4 text-sm">Conteúdo do sheet.</p>
      </SheetContent>
    </Sheet>
  ),
};

export const DropdownStory: StoryObj = {
  name: 'DropdownMenu',
  render: () => (
    <DropdownMenu>
      <DropdownTrigger />
      <DropdownMenuContent>
        <DropdownMenuLabel>Conta</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem>Editar</DropdownMenuItem>
        <DropdownMenuItem>Duplicar</DropdownMenuItem>
        <DropdownMenuItem>Excluir</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ),
};

function DropdownTrigger() {
  return (
    <DropdownMenuTrigger asChild>
      <Button variant="outline">Abrir menu</Button>
    </DropdownMenuTrigger>
  );
}

export const ConfirmDialogStory: StoryObj = {
  name: 'ConfirmDialog',
  render: () => {
    function Demo() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Button variant="destructive" onClick={() => setOpen(true)}>
            Excluir persona
          </Button>
          <ConfirmDialog
            open={open}
            onClose={() => setOpen(false)}
            onConfirm={() => setOpen(false)}
            title="Excluir persona?"
            body="Esta ação não pode ser desfeita."
            tone="destructive"
            cancelLabel="Cancelar"
            confirmLabel="Excluir"
          />
        </>
      );
    }
    return <Demo />;
  },
};

export const SidePanelStory: StoryObj = {
  name: 'SidePanel',
  render: () => {
    function Demo() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Button variant="outline" onClick={() => setOpen(true)}>
            Abrir painel
          </Button>
          <SidePanel open={open} onClose={() => setOpen(false)} title="Detalhes" closeLabel="Fechar">
            <p className="text-sm">Conteúdo do painel lateral.</p>
          </SidePanel>
        </>
      );
    }
    return <Demo />;
  },
};

export const CalendarStory: StoryObj = {
  name: 'Calendar',
  render: () => {
    function Demo() {
      const [selected, setSelected] = useState<Date | undefined>(new Date());
      return <Calendar mode="single" selected={selected} onSelect={setSelected} />;
    }
    return <Demo />;
  },
};

export const CommandStory: StoryObj = {
  name: 'Command',
  render: () => (
    <Command style={{ maxWidth: 420 }}>
      <CommandInput placeholder="Buscar comando..." />
      <CommandList>
        <CommandEmpty>Nenhum comando encontrado.</CommandEmpty>
        <CommandGroup heading="Posts">
          <CommandItem>Novo post</CommandItem>
          <CommandItem>Agendar</CommandItem>
        </CommandGroup>
      </CommandList>
    </Command>
  ),
};
